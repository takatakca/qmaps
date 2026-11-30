import { describe, expect, it } from "vitest";
import { directoryMapLocations, directoryMapProjection, fitDirectoryMap, mapHeight, mapWidth } from "@/lib/directoryMap";

const point = (id: string, latitude: number | null, longitude: number | null, name = id) => ({ id, name, address: "", city: "Montréal", latitude, longitude });

describe("coordinates for the public catalogue map", () => {
  it("groups exact co-location and rejects missing, nonfinite, or out-of-range positions", () => {
    const places = [point("a", 45.58, -73.58), point("b", 45.58, -73.58), point("c", 45.580001, -73.58),
      point("d", null, -73), point("e", 45, null), point("f", 91, 0), point("g", 5, -181), point("h", Infinity, 0), point("i", 0, NaN)];
    const result = directoryMapLocations(places);
    expect(result).toMatchObject({ mapped: 3, unmapped: 6 });
    expect(result.locations.map(location => location.places.map(p => p.id))).toEqual([["a", "b"], ["c"]]);
    expect(result.locations[1].latitude).toBe(45.580001);
  });

  it("omits only the known exact example identifiers and titles", () => {
    const id = "a9bf0001-0000-4000-8000-000000000002";
    const matches = directoryMapLocations([
      point(id, 45, -73, "QMAPS Démo — Café du quartier"),
      point("commercial", 45, -73, "QMAPS Démo — Café du quartier"),
      point(id, 46, -74, "A different listing title"),
    ]);
    expect(matches.mapped).toBe(2);
    expect(matches.unmapped).toBe(0);
    expect(matches.locations.map(group => group.places[0].name)).toEqual([
      "QMAPS Démo — Café du quartier", "A different listing title",
    ]);
  });

  it("fits distant results and projects north upwards and west leftwards", () => {
    const { locations } = directoryMapLocations([point("west", 45.4, -74), point("east", 47, -71)]);
    const project = directoryMapProjection(fitDirectoryMap(locations), 1);
    const west = project(45.4, -74);
    const east = project(47, -71);
    expect(west.x).toBeGreaterThan(0);
    expect(east.x).toBeLessThan(mapWidth);
    expect(west.x).toBeLessThan(east.x);
    expect(east.y).toBeGreaterThan(0);
    expect(west.y).toBeLessThan(mapHeight);
    expect(west.y).toBeGreaterThan(east.y);
  });
});
