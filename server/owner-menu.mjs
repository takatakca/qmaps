import { ApiError } from "./accounts.mjs";

const canonicalUuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const revision = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{6}Z$/;
const shaped = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
export const isOwnerMenuRevision = value => typeof value === "string" && value.length === 27 && revision.test(value);

export function encodeOwnerMenuCursor(sortOrder, itemId) {
  return Buffer.from(JSON.stringify([sortOrder, itemId])).toString("base64url");
}

export function ownerMenuCursor(params) {
  const tokens = params.getAll("cursor");
  if (tokens.length === 0) return [null, null];
  try {
    const [token] = tokens;
    if (tokens.length === 1 && token.length <= 80 && /^[A-Za-z0-9_-]+$/.test(token)) {
      const decoded = JSON.parse(Buffer.from(token, "base64url").toString("utf8"));
      if (Array.isArray(decoded) && decoded.length === 2) {
        const [sortOrder, itemId] = decoded;
        if (Number.isInteger(sortOrder) && sortOrder >= -2_147_483_648 && sortOrder <= 2_147_483_647 &&
          typeof itemId === "string" && itemId.length === 36 && canonicalUuid.test(itemId) &&
          encodeOwnerMenuCursor(sortOrder, itemId) === token) return decoded;
      }
    }
  } catch { /* The exact cursor format is not an API surface. */ }
  throw new ApiError(400, "Curseur de menu invalide");
}

export function ownerMenuAvailabilityFields(data) {
  if (!shaped(data, ["expected", "isAvailable", "confirmed"]) || data.confirmed !== true ||
    typeof data.isAvailable !== "boolean" || !shaped(data.expected, ["isAvailable", "revision"]) ||
    typeof data.expected.isAvailable !== "boolean" || !isOwnerMenuRevision(data.expected.revision))
    throw new ApiError(400, "Disponibilité de menu invalide");
  return [data.expected.isAvailable, data.expected.revision, data.isAvailable];
}
