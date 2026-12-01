export function publicListingDirections(latitude: unknown, longitude: unknown): string | null {
  // Use the same conservative Québec envelope as the map-pin import operator.
  // Never guess a point from the address or add a city-centre fallback.
  if (typeof latitude !== "number" || !Number.isFinite(latitude) || latitude < 44.5 || latitude > 62.7 ||
      typeof longitude !== "number" || !Number.isFinite(longitude) || longitude < -80 || longitude > -56.8) return null;
  // The classic table used Montréal's centre as a default before null coordinates were allowed.
  if (latitude === 45.5017 && longitude === -73.5673) return null;

  const params = new URLSearchParams({ api: "1", destination: `${latitude},${longitude}` });
  return `https://www.google.com/maps/dir/?${params}`;
}
