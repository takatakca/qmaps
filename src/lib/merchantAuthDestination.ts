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
  ["merchant-billing", "/merchant/billing"],
  ["merchant-plans", "/merchant/billing/plans"],
]);

export function merchantLoginPath(pathname: string) {
  const route = pathname.replace(/\/+$/, "").toLowerCase();
  const params = new URLSearchParams({ role: "merchant" });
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
