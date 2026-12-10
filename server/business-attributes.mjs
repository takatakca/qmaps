// Classic merchant attributes moved to the independent QMAPS API.
// Unknown legacy values are preserved only when they already exist in the
// expected snapshot; clients cannot introduce new arbitrary labels.
export const BUSINESS_ATTRIBUTE_OPTIONS = Object.freeze({
  payment_methods: ["Espèces", "Débit", "Carte de crédit", "Apple Pay", "Google Pay", "Interac", "Paiement en ligne"],
  languages: ["Français", "Anglais", "Espagnol", "Arabe", "Autre"],
  accessibility: [
    "Entrée accessible en fauteuil roulant",
    "Toilettes accessibles",
    "Stationnement accessible",
    "Entrée sans marches",
    "Service en bordure de trottoir",
  ],
});
const FIELDS = Object.keys(BUSINESS_ATTRIBUTE_OPTIONS);
const record = value => !!value && typeof value === "object" && !Array.isArray(value);
const stringArray = value => Array.isArray(value) && value.length <= 100 &&
  value.every(item => typeof item === "string" && item.length > 0 && item.length <= 120);

export function canonicalBusinessAttributes(next, expected) {
  if (!record(next) || !record(expected) ||
      Object.keys(next).some(key => !FIELDS.includes(key)) ||
      Object.keys(expected).some(key => !FIELDS.includes(key)) ||
      !FIELDS.every(key => stringArray(next[key]) && stringArray(expected[key]))) return undefined;

  const result = {};
  for (const field of FIELDS) {
    const allowed = BUSINESS_ATTRIBUTE_OPTIONS[field];
    const baseline = expected[field];
    const values = next[field];
    if (new Set(values).size !== values.length) return undefined;
    const legacy = baseline.filter(value => !allowed.includes(value));
    // The old modal never exposed unknown values as chips, so they must survive
    // an edit unchanged. New unknown labels are rejected.
    if (legacy.some(value => !values.includes(value)) ||
        values.some(value => !allowed.includes(value) && !legacy.includes(value))) return undefined;
    result[field] = [...allowed.filter(value => values.includes(value)), ...legacy];
  }
  return result;
}

export function projectBusinessAttributes(row) {
  const expected = {};
  for (const field of FIELDS) expected[field] = Array.isArray(row[field]) ? row[field] : [];
  return { id: row.id, ...expected, expected };
}
