// Attributs structurés de commerce — port serveur de src/lib/businessAttributes.ts
// (schéma, nettoyage, projection héritée). Seules les commodités
// boolean/single/multi sont éditées ; toute autre clé d'attributes (dont la
// provenance qmaps_directory_import) est préservée par la fusion côté SQL.
const BOOLEAN_KEYS = [
  "Wheelchair Accessible", "ADA-compliant main entrance", "QR code menus available", "No steps or stairs",
  "ADA-compliant restroom", "ASL proficient", "Braille menus available", "Accessible parking near entrance",
  "Closed captioning on TVs", "Drive-Thru", "Water Service", "Has ATM", "LGBTQ-owned", "Black-owned",
  "Veteran-owned", "Woman-owned", "Latino-owned", "Asian-owned", "Bike Parking", "Bring your own cup allowed",
  "Plastic-free packaging", "Compostable containers available", "Provides reusable tableware",
  "EV charging station available", "Child care available", "Changing tables", "Stroller parking", "High chairs",
  "Kids menu", "Play area", "Lactation room", "Offers Delivery", "Offers Takeout", "Bottomless mimosas",
  "Happy Hour Specials", "Accepts cash", "Takes Reservations", "Outdoor Seating", "Covered outdoor seating",
  "Heated outdoor seating", "Rooftop seating", "Caters", "Private dining", "Dogs Allowed", "Good for Happy Hour",
  "Has TV", "Reusable cup discount",
];
// group id → { kind, values }
const CHOICE_GROUPS = {
  accepted_cards: { kind: "multi", values: ["Credit", "Debit", "None"] },
  parking: { kind: "multi", values: ["Valet", "Garage", "Street", "Private Lot"] },
  alcohol: { kind: "single", values: ["Beer & Wine Only", "Full Bar", "No"] },
  wifi: { kind: "single", values: ["Free", "Paid", "No"] },
  large_party_gratuity: { kind: "single", values: ["Gratuity included", "Tipping optional", "Tip"] },
  tip: { kind: "single", values: ["We suggest gratuity", "Tipping optional"] },
};
export const editableLegacyAmenities = [
  ...BOOLEAN_KEYS,
  ...Object.entries(CHOICE_GROUPS).flatMap(([key, { values }]) => values.map(value => `${key}::${value}`)),
];
const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
export const AMENITY_SUBKEYS = ["boolean", "single", "multi"];

// Projection brute de la sous-partie commodités d'un document attributes
// stocké, pour la comparaison de version (jsonb, insensible à l'ordre).
export function rawAmenityProjection(attributes) {
  const a = isObject(attributes) ? attributes : {};
  return {
    boolean: isObject(a.boolean) ? a.boolean : {},
    single: isObject(a.single) ? a.single : {},
    multi: isObject(a.multi) ? a.multi : {},
  };
}

// An edit must provide the exact sections from the previous read. Older
// clients can still omit the separate legacy snapshot.
export function parseAmenityRevision(input) {
  if (!isObject(input) ||
      !AMENITY_SUBKEYS.every(key => Object.hasOwn(input, key) && isObject(input[key])) ||
      Object.keys(input).some(key => key !== "legacyAmenities" && !AMENITY_SUBKEYS.includes(key))) return null;
  const { boolean, single, multi, legacyAmenities } = input;
  if (legacyAmenities !== undefined && legacyAmenities !== null &&
      (!Array.isArray(legacyAmenities) || !legacyAmenities.every(value =>
        value === null || (typeof value === "string" && value.isWellFormed() && !value.includes("\0"))))) return null;
  return { structured: { boolean, single, multi }, legacy: legacyAmenities };
}

// Lecture structurée avec repli sur le tableau hérité amenities.
export function parseAttributes(input) {
  const out = { boolean: {}, single: {}, multi: {} };
  const raw = input?.attributes;
  if (isObject(raw)) {
    const b = isObject(raw.boolean) ? raw.boolean : {};
    const s = isObject(raw.single) ? raw.single : {};
    const m = isObject(raw.multi) ? raw.multi : {};
    for (const [k, v] of Object.entries(b)) if (typeof v === "boolean") out.boolean[k] = v;
    for (const [k, v] of Object.entries(s)) if (typeof v === "string" && v.length > 0) out.single[k] = v;
    for (const [k, v] of Object.entries(m)) {
      if (Array.isArray(v)) { const c = v.filter((x) => typeof x === "string"); if (c.length) out.multi[k] = c; }
    }
    if (Object.keys(out.boolean).length + Object.keys(out.single).length + Object.keys(out.multi).length > 0) return out;
  }
  const choiceIds = new Set(Object.keys(CHOICE_GROUPS));
  for (const entry of Array.isArray(input?.amenities) ? input.amenities : []) {
    if (typeof entry !== "string") continue;
    const idx = entry.indexOf("::");
    if (idx === -1) { out.boolean[entry] = true; continue; }
    const groupId = entry.substring(0, idx), value = entry.substring(idx + 2);
    if (!choiceIds.has(groupId)) continue;
    if (CHOICE_GROUPS[groupId].kind === "single") out.single[groupId] = value;
    else { const arr = out.multi[groupId] ?? []; if (!arr.includes(value)) arr.push(value); out.multi[groupId] = arr; }
  }
  return out;
}

// Ne garde que les clés et valeurs du schéma courant; renvoie null si l'entrée
// n'est pas la forme structurée attendue (clés réservées rejetées).
export function sanitizeAttributes(input) {
  if (!isObject(input)) return null;
  if (Object.keys(input).some((k) => !AMENITY_SUBKEYS.includes(k))) return null;
  const { boolean: b = {}, single: s = {}, multi: m = {} } = input;
  if (!isObject(b) || !isObject(s) || !isObject(m)) return null;
  const allowedBoolean = new Set(BOOLEAN_KEYS);
  const out = { boolean: {}, single: {}, multi: {} };
  for (const [k, v] of Object.entries(b)) {
    if (typeof v !== "boolean") return null;
    if (allowedBoolean.has(k) && v) out.boolean[k] = true;
  }
  for (const [k, v] of Object.entries(s)) {
    if (typeof v !== "string") return null;
    const group = CHOICE_GROUPS[k];
    if (group && group.kind === "single" && group.values.includes(v)) out.single[k] = v;
  }
  for (const [k, v] of Object.entries(m)) {
    if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) return null;
    const group = CHOICE_GROUPS[k];
    if (!group || group.kind !== "multi") continue;
    const cleaned = [...new Set(v.filter((x) => group.values.includes(x)))];
    if (cleaned.length) out.multi[k] = cleaned;
  }
  return out;
}

export function toLegacyAmenities(attrs) {
  const list = [];
  for (const [k, v] of Object.entries(attrs.boolean)) if (v) list.push(k);
  for (const [k, v] of Object.entries(attrs.single)) if (v) list.push(`${k}::${v}`);
  for (const [k, vals] of Object.entries(attrs.multi)) for (const v of vals) list.push(`${k}::${v}`);
  return list.sort((a, b) => a.localeCompare(b));
}
