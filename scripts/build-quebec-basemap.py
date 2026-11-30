#!/usr/bin/env python3
"""Build the local Québec outline and major waters from three Natural Earth files."""

import argparse
import json
from pathlib import Path


def features(directory, filename):
    return json.loads((directory / (filename + ".geojson")).read_text(encoding="utf-8"))["features"]


def paths(geometry):
    """Yield polygon rings and line strings without connecting separate paths."""
    if not geometry:
        return
    kind, coords = geometry["type"], geometry["coordinates"]
    if kind == "LineString":
        yield coords
    elif kind in {"Polygon", "MultiLineString"}:
        yield from coords
    elif kind == "MultiPolygon":
        for polygon in coords:
            yield from polygon


def around_quebec(path):
    return (path and min(p[0] for p in path) <= -56 and max(p[0] for p in path) >= -82
            and min(p[1] for p in path) <= 63 and max(p[1] for p in path) >= 44)


def compact(path):
    # Keep the overview light. The basemap is not a street-level layer.
    keep, segments = {0, len(path) - 1}, [(0, len(path) - 1)]
    while segments:
        start, end = segments.pop()
        ax, ay = path[start]
        bx, by = path[end]
        vx, vy = bx - ax, by - ay
        length = vx * vx + vy * vy
        furthest, maximum = None, 0.003 ** 2
        for i in range(start + 1, end):
            x, y = path[i][0] - ax, path[i][1] - ay
            t = max(0, min(1, (x * vx + y * vy) / length)) if length else 0
            distance = (x - t * vx) ** 2 + (y - t * vy) ** 2
            if distance > maximum:
                furthest, maximum = i, distance
        if furthest is not None:
            keep.add(furthest)
            segments.extend(((start, furthest), (furthest, end)))
    simplified = [path[i] for i in sorted(keep)]
    if path[0] == path[-1] and len(simplified) < 4:
        simplified = path
    return [[round(x, 4), round(y, 4)] for x, y in simplified]


def waters(directory, filename):
    return [compact(path) for feature in features(directory, filename)
            if feature["properties"]["scalerank"] <= 5
            for path in paths(feature["geometry"]) if around_quebec(path)]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sources", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    candidates = [f for f in features(args.sources, "ne_50m_admin_1_states_provinces")
                  if f["properties"]["iso_3166_2"] == "CA-QC"]
    if len(candidates) != 1:
        parser.error("Expected one CA-QC boundary in the Natural Earth input")
    geometry = {
        "quebec": [compact(path) for path in paths(candidates[0]["geometry"]) if path],
        "lakes": waters(args.sources, "ne_10m_lakes"),
        "rivers": waters(args.sources, "ne_10m_rivers_lake_centerlines"),
    }
    if not all(geometry.values()):
        parser.error("Incomplete Québec outline or waters")
    args.output.write_text(json.dumps(geometry, separators=(",", ":")) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
