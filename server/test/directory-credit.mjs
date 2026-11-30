import assert from "node:assert/strict";
import { test } from "node:test";
import { publicDirectoryImport } from "../directory-credit.mjs";

const cohort = "mtl-2026-11-27-v1";

test("projects exactly the credits of the seven FLEXS sources", () => {
  for (const [source, licence, external_id] of [
    ["rbq", "CC-BY-4.0", "A1-203.4"],
    ["mtl_food", "CC-BY-4.0", "127245"],
    ["mtl_shops", "CC-BY-4.0", "L-004_2"],
    ["opc", "CC-BY-4.0", "0005-"],
    ["sit", "CC-BY-4.0", "MTL:5/Point"],
    ["shb", "CC0-1.0", "A"],
    ["osm", "ODbL-1.0", "node/1234"],
  ]) {
    assert.deepEqual(
      publicDirectoryImport({ source, licence, external_id, cohort, url: "https://example.com", internal: true }),
      { source, licence, external_id, ...(source === "mtl_food" ? { cohort } : {}) },
    );
  }
});

test("rejects unknown sources and mismatched licences", () => {
  for (const marker of [
    null, {}, { source: "__proto__", external_id: "55" },
    { source: "on2go.ca", licence: "CC-BY-4.0", external_id: "55" },
    { source: "req", licence: "CC-BY-NC-SA-4.0", external_id: "55" },
    { source: "rbq", licence: "CC0-1.0", external_id: "55" },
    { source: "shb", licence: "CC-BY-4.0", external_id: "55" },
    { source: "osm", licence: "CC-BY-4.0", external_id: "55" },
  ]) {
    assert.equal(publicDirectoryImport(marker), null);
  }
});

test("bounds non-municipal references to safe ASCII starting with an alphanumeric", () => {
  const project = external_id => publicDirectoryImport({ source: "sit", licence: "CC-BY-4.0", external_id });
  for (const external_id of ["A", "0", "Abc-123_.:/Z", "A.", "A:", "A".repeat(240)]) {
    assert.equal(project(external_id)?.external_id, external_id);
  }
  for (const external_id of [
    "", 42, "A".repeat(241), "A\n", "É1", "A B", "A?B", "A@B", "A\\B", "-A", "/A",
  ]) {
    assert.equal(project(external_id), null);
  }
});

test("preserves the Montréal pilot reference and valid cohort without exposing other metadata", () => {
  const project = (external_id, cohort) => publicDirectoryImport({ source: "mtl_food", licence: "CC-BY-4.0", external_id, cohort });
  assert.deepEqual(project("1", cohort), { source: "mtl_food", licence: "CC-BY-4.0", external_id: "1", cohort });
  assert.deepEqual(project("9".repeat(20), "https://example.com"), {
    source: "mtl_food", licence: "CC-BY-4.0", external_id: "9".repeat(20),
  });
  for (const external_id of ["0", "01", "1a", "1-2", "1\n", "9".repeat(21)]) {
    assert.equal(project(external_id, cohort), null);
  }
});
