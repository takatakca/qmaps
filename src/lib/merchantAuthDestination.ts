const billingPath = "/merchant/billing";
const checkoutReturnIntent = "merchant-checkout-return";

// A login may only resume one of these fixed, protected merchant screens.
const merchantPages = new Map([
  ["merchant-marketplace", "/merchant/marketplace"],
  ["merchant-business-info", "/merchant/business-info"],
  ["merchant-menu", "/merchant/menu"],
  ["merchant-photos", "/merchant/photos"],
  ["merchant-highlights", "/merchant/highlights"],
  ["merchant-cta", "/merchant/cta"],
  ["merchant-guest-manager", "/merchant/guest-manager"],
  ["merchant-ads", "/merchant/ads"],
  ["merchant-sponsored", "/merchant/sponsored"],
  ["merchant-billing", billingPath],
  [checkoutReturnIntent, billingPath + "?checkout=success"],
  ["merchant-plans", "/merchant/billing/plans"],
]);

export function merchantLoginPath(pathname: string, search = "") {
  const route = pathname.replace(/\/+$/, "").toLowerCase();
  const params = new URLSearchParams({ role: "merchant" });
  if (route === billingPath) {
    const checkout = new URLSearchParams(search).getAll("checkout");
    if (checkout.length === 1 && checkout[0] === "success") {
      // Resume the verification screen, not a confirmation of payment.
      params.set("next", checkoutReturnIntent);
      return "/auth?" + params;
    }
  }
  for (const [intent, path] of merchantPages) {
    if (path === route) {
      params.set("next", intent);
      break;
    }
  }
  return "/auth?" + params;
}

export function merchantAuthDestination(intent: string | null) {
  return (intent ? merchantPages.get(intent) : undefined) ?? "/merchant";
}
