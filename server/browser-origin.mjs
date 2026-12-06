const productionOrigins = [
  "https://qmaps.ca", "https://www.qmaps.ca", "https://qmaps.takatak.ca",
];

// An isolated installation can name its own exact HTTPS origins. A malformed
// explicit list fails closed; it never silently restores the production list.
export function allowedBrowserOrigin(origin, getEnv = name => process.env[name]) {
  if (typeof origin !== "string") return false;
  const configured = getEnv("QMAPS_BROWSER_ORIGINS");
  const values = configured === undefined || configured === ""
    ? productionOrigins
    : configured.split(",").map(value => value.trim());
  if (!values.length || values.some(value => {
    try {
      const parsed = new URL(value);
      return parsed.protocol !== "https:" || parsed.origin !== value;
    } catch {
      return true;
    }
  })) return false;
  return values.includes(origin);
}
