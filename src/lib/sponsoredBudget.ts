export const sponsoredBudgetError = "Indiquez un budget positif en dollars canadiens, avec au plus deux décimales, ou laissez le champ vide.";

/** Blank is no budget. Invalid or out-of-range values must not create a draft. */
export function parseOptionalSponsoredBudgetCents(value: string): number | null | undefined {
  const text = value.trim();
  if (!text) return null;
  if (!/^\d{1,8}(?:[.,]\d{1,2})?$/.test(text)) return undefined;
  const [dollars, cents = ""] = text.split(/[.,]/);
  const amount = Number(dollars) * 100 + Number(cents.padEnd(2, "0"));
  return amount > 0 && amount <= 2_147_483_647 ? amount : undefined;
}
