const MAX_YEAR = new Date().getFullYear();
const hasForbiddenControl = (value) => Array.from(value).some((character) => {
  const code = character.codePointAt(0);
  return code !== 9 && code !== 10 && code !== 13 &&
    ((code >= 0 && code <= 31) || (code >= 127 && code <= 159));
});

/** Validate the Classic history fields without silently trimming legacy text. */
export function canonicalBusinessHistory(foundingYear, businessHistory) {
  if (foundingYear !== null &&
      (!Number.isInteger(foundingYear) || foundingYear < 1000 || foundingYear > MAX_YEAR)) return undefined;
  if (businessHistory !== null &&
      (typeof businessHistory !== "string" || Array.from(businessHistory).length > 2000 ||
        hasForbiddenControl(businessHistory))) return undefined;
  return { founding_year: foundingYear, business_history: businessHistory };
}
