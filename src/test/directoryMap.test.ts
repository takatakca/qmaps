import { describe, expect, it } from "vitest";
import geometry from "@/assets/maps/quebec.json";
import { directoryMapLocations, directoryMapProjection, fitDirectoryMap, mapHeight, mapWidth } from "@/lib/directoryMap";

const point = (id: string, latitude: number | null, longitude: number | null, name = id) => ({ id, name, address: "", city: "Montréal", latitude, longitude });

describe("coordinates for the public catalogue map", () => {
  it("groups exact co-location and rejects missing, nonfinite, or out-of-range positions", () => {
    const places = [point("a", 45.58, -73.58), point("b", 45.58, -73.58), point("c", 45.580001, -73.58),
      point("d", null, -73), point("e", 45, null), point("f", 91, 0), point("g", 5, -181), point("h", Infinity, 0), point("i", 0, NaN)];
    const result = directoryMapLocations(places);
    expect(result).toMatchObject({ mapped: 3, unmapped: 6, excludedExamples: 0 });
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
    expect(matches.excludedExamples).toBe(1);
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

  it("keeps the bundled Québec basemap geometrically valid and geographically bounded", () => {
    expect(geometry.quebec.length).toBeGreaterThan(0);
    expect(geometry.lakes.length).toBeGreaterThan(0);
    expect(geometry.rivers.length).toBeGreaterThan(0);
    for (const path of [...geometry.quebec, ...geometry.lakes, ...geometry.rivers]) {
      expect(path.length).toBeGreaterThanOrEqual(2);
      for (const coordinate of path) {
        expect(coordinate).toHaveLength(2);
        const [longitude, latitude] = coordinate;
        expect(Number.isFinite(longitude)).toBe(true);
        expect(Number.isFinite(latitude)).toBe(true);
        // Water features are kept whole when their paths intersect Québec;
        // their vertices can extend beyond the provincial outline.
        expect(longitude).toBeGreaterThanOrEqual(-85);
        expect(longitude).toBeLessThanOrEqual(-56);
        expect(latitude).toBeGreaterThanOrEqual(43);
        expect(latitude).toBeLessThanOrEqual(63);
      }
    }
    for (const ring of [...geometry.quebec, ...geometry.lakes]) {
      expect(ring[0]).toEqual(ring[ring.length - 1]);
    }
  });
});
