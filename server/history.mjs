const MAX_YEAR = new Date().getFullYear();
const MAX_STORED_YEAR = 9999;
const emptyHistory = { founding_year: null, business_history: null };
const validYear = (year, max) => year === null || (Number.isInteger(year) && year >= 1000 && year <= max);
const storableText = (value) => value === null ||
  (typeof value === "string" && value.isWellFormed() && !value.includes("\0"));
const hasForbiddenControl = (value) => Array.from(value).some((character) => {
  const code = character.codePointAt(0);
  return code !== 9 && code !== 10 && code !== 13 &&
    ((code >= 0 && code <= 31) || (code >= 127 && code <= 159));
});

/** Keep exact legacy fields only when the guarded write matches the stored revision. */
export function canonicalBusinessHistory(foundingYear, businessHistory, expected = emptyHistory) {
  if (!validYear(expected.founding_year, MAX_STORED_YEAR) || !storableText(expected.business_history)) return undefined;
  if (foundingYear !== expected.founding_year && !validYear(foundingYear, MAX_YEAR)) return undefined;
  if (businessHistory !== expected.business_history && businessHistory !== null &&
      (!storableText(businessHistory) || Array.from(businessHistory).length > 2000 ||
        hasForbiddenControl(businessHistory))) return undefined;
  return { founding_year: foundingYear, business_history: businessHistory };
}
