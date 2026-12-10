import { ApiError } from "./accounts.mjs";
import { claimRequestId } from "./claims.mjs";

const shaped = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

export function menuDraftInput(data) {
  const invalid = () => { throw new ApiError(400, "Contenu du brouillon de menu invalide."); };
  const { fields, confirmed } = data;
  if (!shaped(data, ["requestId", "fields", "confirmed"]) || confirmed !== true ||
    !shaped(fields, ["name", "description", "category", "priceCents", "currency"]) || fields.currency !== "CAD") invalid();
  const requestId = claimRequestId(data);
  const menuText = (value, cap, optional, multiline = false) => {
    if (optional && value === null) return null;
    if (typeof value !== "string" || !value.isWellFormed()) invalid();
    const checked = multiline ? value.replace(/[\t\n\r]/g, "") : value;
    if (/\p{Cc}/u.test(checked)) invalid();
    const trimmed = value.trim();
    if ((!optional && !trimmed) || Array.from(trimmed).length > cap) invalid();
    return trimmed || null;
  };
  const name = menuText(fields.name, 160, false);
  const description = menuText(fields.description, 1500, true, true);
  const category = menuText(fields.category, 120, true);
  const { priceCents } = fields;
  if (priceCents !== null && (!Number.isInteger(priceCents) || priceCents < 0 || priceCents > 2147483647)) invalid();
  return [requestId, name, description, category, priceCents];
}
