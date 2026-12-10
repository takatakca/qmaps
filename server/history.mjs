const MAX_YEAR = new Date().getFullYear();
const hasForbiddenControl = (value) => /[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F]/u.test(value);

/** Validate the Classic history fields without silently trimming legacy text. */
export function canonicalBusinessHistory(foundingYear, businessHistory) {
  if (foundingYear !== null &&
      (!Number.isInteger(foundingYear) || foundingYear < 1000 || foundingYear > MAX_YEAR)) return undefined;
  if (businessHistory !== null &&
      (typeof businessHistory !== "string" || Array.from(businessHistory).length > 2000 ||
        hasForbiddenControl(businessHistory))) return undefined;
  return { founding_year: foundingYear, business_history: businessHistory };
}
