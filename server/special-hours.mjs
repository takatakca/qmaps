// Canonical date-keyed exceptions for a business's special opening hours.
// The weekly hours contract is intentionally unchanged: exceptions replace the
// entire Québec civil day, and an earlier close means the following day.
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_DATES = 366;
const MAX_NOTE_LENGTH = 100;
// The PUT carries both the new calendar and its exact prior snapshot. Each
// compact date entry fits its key, two periods and separators in 128 bytes
// plus up to six JSON escape bytes per UTF-16 unit of the note.
export const specialHoursBodyLimit = 2 * MAX_DATES * (128 + 6 * MAX_NOTE_LENGTH) + 64;
const record = (value) => !!value && typeof value === "object" && !Array.isArray(value);
const validDate = (key) => {
  const match = DATE.exec(key);
  if (!match) return false;
  const [, y, m, d] = match;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  return date.getUTCFullYear() === Number(y) && date.getUTCMonth() === Number(m) - 1 &&
    date.getUTCDate() === Number(d);
};
const validBlock = (block) => record(block) && Object.keys(block).every(k => ["open", "close"].includes(k)) &&
  typeof block.open === "string" && typeof block.close === "string" &&
  HHMM.test(block.open) && HHMM.test(block.close) && block.open !== block.close;

/**
 * Return a stable, validated map of YYYY-MM-DD overrides, or undefined when
 * invalid. null means clear all overrides. Empty objects canonicalize to null.
 * Closing before opening is valid and explicitly represents an overnight span.
 */
export function canonicalSpecialHours(raw) {
  if (raw === null) return null;
  if (!record(raw) || Object.keys(raw).length > MAX_DATES) return undefined;
  const dates = Object.keys(raw).sort();
  const out = {};
  for (const date of dates) {
    const day = raw[date];
    if (!validDate(date) || !record(day) ||
        Object.keys(day).some(k => !["closed", "blocks", "note"].includes(k)) ||
        typeof day.closed !== "boolean" || !Array.isArray(day.blocks) || day.blocks.length > 2) return undefined;
    if (day.note !== undefined && day.note !== null &&
        (typeof day.note !== "string" || !day.note.isWellFormed() ||
          day.note.length > MAX_NOTE_LENGTH || /\p{Cc}/u.test(day.note))) return undefined;
    if (day.closed && day.blocks.length !== 0) return undefined;
    if (!day.closed && day.blocks.length === 0) return undefined;
    if (!day.blocks.every(validBlock)) return undefined;
    const canonical = { closed: day.closed, blocks: day.closed ? [] : day.blocks.map(b => ({ open: b.open, close: b.close })) };
    if (day.note !== undefined && day.note !== null) canonical.note = day.note;
    out[date] = canonical;
  }
  return dates.length === 0 ? null : out;
}
