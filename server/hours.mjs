// Horaires hebdomadaires structurés — port serveur de src/lib/businessHours.ts
// (validation, canonisation, résumé texte). Le client envoie la semaine éditée ;
// le serveur la valide, la canonise et calcule le résumé affiché publiquement.
export const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
// A guarded save carries two weekly snapshots, including JSON-escaped notes.
export const weeklyHoursBodyLimit = 32_768;
const DAY_LABELS_FR = {
  monday: "Lundi", tuesday: "Mardi", wednesday: "Mercredi", thursday: "Jeudi",
  friday: "Vendredi", saturday: "Samedi", sunday: "Dimanche",
};
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const isValidTime = (s) => typeof s === "string" && HHMM.test(s);
const toMinutes = (s) => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };
// Une fermeture avant l'ouverture termine le quart le lendemain ; seul open===close est refusé.
const isValidBlock = (b) => isValidTime(b.open) && isValidTime(b.close) && toMinutes(b.open) !== toMinutes(b.close);
const isRecord = (v) => !!v && typeof v === "object" && !Array.isArray(v);

// Canonise une semaine fournie par le client. Renvoie null si la forme est
// invalide (jour inconnu excepté), si une plage active est invalide, ou si un
// jour ouvert compte plus de deux plages — mêmes règles que l'éditeur Classic.
export function canonicalWeeklyHours(raw, expected) {
  if (!isRecord(raw)) return null;
  if (Object.keys(raw).some((key) => !DAYS.includes(key))) return null;
  if (!DAYS.some((day) => day in raw)) return null;
  const out = {};
  for (const day of DAYS) {
    const value = raw[day];
    if (value === undefined) { out[day] = { closed: true, blocks: [] }; continue; }
    if (!isRecord(value)) return null;
    if (Object.keys(value).some((key) => !["closed", "blocks", "note"].includes(key))) return null;
    if (value.note !== undefined && value.note !== null && typeof value.note !== "string") return null;
    const note = typeof value.note === "string" ? value.note : null;
    const previousDay = isRecord(expected) ? expected[day] : null;
    // SQL verifies the entire expected week under lock before retaining an inherited note.
    const inheritedNote = isRecord(previousDay) && previousDay.note === note;
    if (note !== null && (!note.isWellFormed() || note.includes("\u0000") ||
        (!inheritedNote && (note.length > 300 || /\p{Cc}/u.test(note))))) return null;
    const { closed = false, blocks: rawBlocks = [] } = value;
    if (typeof closed !== "boolean" || !Array.isArray(rawBlocks) || rawBlocks.length > 2) return null;
    const blocks = [];
    for (const block of rawBlocks) {
      if (!isRecord(block) || typeof block.open !== "string" || typeof block.close !== "string"
          || Object.keys(block).some((key) => !["open", "close"].includes(key))) return null;
      if (!isValidBlock(block)) return null;
      blocks.push({ open: block.open, close: block.close });
    }
    const isClosed = closed || blocks.length === 0;
    const canonicalDay = { closed: isClosed, blocks: isClosed ? [] : blocks };
    if (note !== null) canonicalDay.note = note;
    out[day] = canonicalDay;
  }
  return out;
}

const formatDayHours = (day) => {
  if (!day || day.closed || day.blocks.length === 0) return "Fermé";
  return day.blocks.map((b) => `${b.open} – ${b.close}${b.close < b.open ? " (lendemain)" : ""}`).join(", ");
};
export const summarizeWeeklyHours = (week) =>
  week ? DAYS.map((d) => `${DAY_LABELS_FR[d]}: ${formatDayHours(week[d])}`).join(" · ") : "";
