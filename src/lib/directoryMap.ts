import type { DirectoryPlace } from "@/lib/ownedDirectory";
import { exampleListingTitle } from "@/lib/exampleListing";

export type MapPlace = Pick<DirectoryPlace, "id" | "name" | "city" | "address" | "latitude" | "longitude">;
export type MapLocation = { id: string; latitude: number; longitude: number; places: MapPlace[] };

export function directoryMapLocations(places: readonly MapPlace[]) {
  const locations = new Map<string, MapLocation>();
  let unmapped = 0;
  let mapped = 0;
  let excludedExamples = 0;
  for (const place of places) {
    if (exampleListingTitle(place)) {
      excludedExamples += 1;
      continue;
    }
    const { latitude, longitude } = place;
    if (typeof latitude !== "number" || !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
        typeof longitude !== "number" || !Number.isFinite(longitude) || Math.abs(longitude) > 180) {
      unmapped += 1;
      continue;
    }
    const id = `${latitude},${longitude}`;
    const location = locations.get(id);
    if (location) location.places.push(place);
    else locations.set(id, { id, latitude, longitude, places: [place] });
    mapped += 1;
  }
  return { locations: [...locations.values()], mapped, unmapped, excludedExamples };
}

export const mapWidth = 720;
export const mapHeight = 440;

// This display projection is only for rendering. The stored point is never
// shifted, used for a distance calculation, or replaced with a city centre.
export function fitDirectoryMap(locations: readonly MapLocation[]) {
  let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
  for (const location of locations) {
    minLat = Math.min(minLat, location.latitude);
    maxLat = Math.max(maxLat, location.latitude);
    minLng = Math.min(minLng, location.longitude);
    maxLng = Math.max(maxLng, location.longitude);
  }
  const center = { latitude: (minLat + maxLat) / 2, longitude: (minLng + maxLng) / 2 };
  const longitudeScale = Math.max(0.05, Math.cos(center.latitude * Math.PI / 180));
  const heightDegrees = Math.max(0.09, maxLat - minLat,
    (maxLng - minLng) * longitudeScale * mapHeight / mapWidth) * 1.35;
  return { center, longitudeScale, heightDegrees };
}

export function directoryMapProjection(frame: ReturnType<typeof fitDirectoryMap>, zoom: number,
  center = frame.center) {
  const scale = mapHeight / frame.heightDegrees * zoom;
  return (latitude: number, longitude: number) => ({
    x: mapWidth / 2 + (longitude - center.longitude) * frame.longitudeScale * scale,
    y: mapHeight / 2 - (latitude - center.latitude) * scale,
  });
}
