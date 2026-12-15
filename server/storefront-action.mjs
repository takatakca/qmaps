import { ApiError } from "./accounts.mjs";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const editable = ["title", "body", "linkUrl", "published"];
const shaped = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const text = (value) => typeof value === "string" && value.isWellFormed() && !value.includes("\u0000");
const content = (value) => [value.title, value.body, value.linkUrl].every(text) && typeof value.published === "boolean";

function normalizedActionUrl(value) {
  const input = value.trim();
  const authority = /^https:\/\/([^/?#]+)/iu.exec(input)?.[1];
  if (!authority || authority.includes("@") || input.length > 2048 || /[\s\p{Cc}\\]/u.test(input)) return null;
  try {
    const url = new URL(input);
    return url.protocol === "https:" && url.hostname && !url.username && !url.password && url.href.length <= 2048
      ? url.href : null;
  } catch {
    return null;
  }
}

export function storefrontActionUpdate(data) {
  const invalid = () => { throw new ApiError(400, "Contenu du bouton d’action invalide."); };
  const { expected, fields, confirmed } = data;
  if (!shaped(data, ["expected", "fields", "confirmed"]) || confirmed !== true ||
    !shaped(fields, editable) || !content(fields) ||
    (expected !== null && (!shaped(expected, ["id", ...editable]) || !content(expected) ||
      typeof expected.id !== "string" || expected.id.length !== 36 || !uuid.test(expected.id)))) invalid();

  if (expected?.published === true && fields.published === false &&
      fields.title === expected.title && fields.body === expected.body && fields.linkUrl === expected.linkUrl)
    return { expected: JSON.stringify(expected), ...fields };

  const title = fields.title.trim();
  const body = fields.body.trim();
  const linkUrl = normalizedActionUrl(fields.linkUrl);
  // Use the public renderer and Classic input limits (UTF-16 units) and
  // leave verified legacy expected values entirely unnormalized.
  if (!title || title.length > 100 || body.length > 2000 || !linkUrl) invalid();
  return { expected: expected === null ? null : JSON.stringify(expected), title, body, linkUrl, published: fields.published };
}
