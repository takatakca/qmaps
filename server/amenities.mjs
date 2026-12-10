// Server-side validation for the merchant amenities contract. Keep this
// whitelist aligned with src/lib/businessAttributes.ts; client input is never
// trusted to write arbitrary JSON keys or public labels.
const BOOLEAN_KEYS = new Set([
  "Wheelchair Accessible", "ADA-compliant main entrance", "QR code menus available",
  "No steps or stairs", "ADA-compliant restroom", "ASL proficient", "Braille menus available",
  "Accessible parking near entrance", "Closed captioning on TVs", "Drive-Thru", "Water Service",
  "Has ATM", "LGBTQ-owned", "Black-owned", "Veteran-owned", "Woman-owned", "Latino-owned",
  "Asian-owned", "Bike Parking", "Bring your own cup allowed", "Plastic-free packaging",
  "Compostable containers available", "Provides reusable tableware", "EV charging station available",
  "Child care available", "Changing tables", "Stroller parking", "High chairs", "Kids menu",
  "Play area", "Lactation room", "Offers Delivery", "Offers Takeout", "Bottomless mimosas",
  "Happy Hour Specials", "Accepts cash", "Takes Reservations", "Outdoor Seating",
  "Covered outdoor seating", "Heated outdoor seating", "Rooftop seating", "Caters",
  "Private dining", "Dogs Allowed", "Good for Happy Hour", "Has TV", "Reusable cup discount",
]);
const CHOICES = new Map([
  ["accepted_cards", new Set(["Credit", "Debit", "None"])],
  ["parking", new Set(["Valet", "Garage", "Street", "Private Lot"])],
  ["alcohol", new Set(["Beer & Wine Only", "Full Bar", "No"])],
  ["wifi", new Set(["Free", "Paid", "No"])],
  ["large_party_gratuity", new Set(["Gratuity included", "Tipping optional", "Tip"])],
  ["tip", new Set(["We suggest gratuity", "Tipping optional"])],
]);
const record = value => !!value && typeof value === "object" && !Array.isArray(value);
const exactKeys = (value, keys) => record(value) && Object.keys(value).every(key => keys.includes(key));

export function canonicalAmenities(attributes, amenities) {
  if (!exactKeys(attributes, ["boolean", "single", "multi"]) ||
      !exactKeys(attributes.boolean, [...BOOLEAN_KEYS]) ||
      !exactKeys(attributes.single, [...CHOICES.keys()]) ||
      !exactKeys(attributes.multi, [...CHOICES.keys()]) ||
      !Array.isArray(amenities) || amenities.length > 100 ||
      amenities.some(value => typeof value !== "string" || value.length > 120)) return undefined;

  const boolean = {};
  for (const [key, value] of Object.entries(attributes.boolean)) {
    if (typeof value !== "boolean") return undefined;
    boolean[key] = value;
  }
  const single = {};
  for (const [key, value] of Object.entries(attributes.single)) {
    if (CHOICES.get(key)?.has(value) !== true || !["alcohol", "wifi", "large_party_gratuity", "tip"].includes(key)) return undefined;
    single[key] = value;
  }
  const multi = {};
  for (const [key, values] of Object.entries(attributes.multi)) {
    if (!["accepted_cards", "parking"].includes(key) || !Array.isArray(values) ||
        values.some(value => !CHOICES.get(key).has(value)) || new Set(values).size !== values.length ||
        (values.includes("None") && values.length !== 1)) return undefined;
    multi[key] = [...values];
  }
  const groups = { boolean, single, multi };
  const legacy = [
    ...Object.entries(boolean).filter(([, value]) => value).map(([key]) => key),
    ...Object.entries(single).map(([key, value]) => key + "::" + value),
    ...Object.entries(multi).flatMap(([key, values]) => values.map(value => key + "::" + value)),
  ];
  const stableSort = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  const legacySorted = legacy.sort(stableSort);
  const submittedSorted = [...amenities].sort(stableSort);
  if (JSON.stringify(legacySorted) !== JSON.stringify(submittedSorted)) return undefined;
  return { attributes: groups, amenities: legacySorted };
}

export function publicAmenities(row) {
  const raw = record(row.attributes) ? row.attributes : {};
  return {
    id: row.id,
    attributes: {
      boolean: record(raw.boolean) ? raw.boolean : {},
      single: record(raw.single) ? raw.single : {},
      multi: record(raw.multi) ? raw.multi : {},
    },
    amenities: Array.isArray(row.amenities) ? row.amenities : [],
  };
}
