// A portal can manage a Stripe customer, never a reference from another provider.
// Preserve historical Stripe records where the provider column was not populated.
export function stripePortalCustomerId(
  provider: string | null | undefined,
  customerId: string | null | undefined,
): string | null {
  if (provider && provider !== "stripe") return null;
  return typeof customerId === "string" && /^cus_[A-Za-z0-9_]+$/.test(customerId) ? customerId : null;
}
