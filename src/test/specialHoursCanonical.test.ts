import { describe, expect, it } from "vitest";
// @ts-expect-error server-only ESM helper intentionally exercised by the browser test suite.
import { canonicalSpecialHours } from "../../server/special-hours.mjs";

const closed = { closed: true, blocks: [] };
const open = (start: string, end: string) => ({ closed: false, blocks: [{ open: start, close: end }] });

describe("canonicalSpecialHours", () => {
  it("canonicalizes sorted date overrides and preserves overnight ranges", () => {
    expect(canonicalSpecialHours({
      "2027-01-01": open("10:00", "17:00"),
      "2026-12-31": { ...open("18:00", "03:00"), note: "Réveillon" },
    })).toEqual({
      "2026-12-31": { ...open("18:00", "03:00"), note: "Réveillon" },
      "2027-01-01": open("10:00", "17:00"),
    });
  });
  it("uses null to clear all dates and treats an empty map as null", () => {
    expect(canonicalSpecialHours(null)).toBeNull();
    expect(canonicalSpecialHours({})).toBeNull();
  });
  it("accepts closed dates and up to two periods", () => {
    expect(canonicalSpecialHours({ "2026-12-25": closed })).toEqual({ "2026-12-25": closed });
    expect(canonicalSpecialHours({ "2026-12-24": { closed: false, blocks: [
      { open: "09:00", close: "12:00" }, { open: "13:00", close: "17:00" },
    ] } })).not.toBeUndefined();
  });
  it.each(["2026-02-30", "2026-13-01", "2026-2-01", "2026-12-00"])("rejects invalid civil date %s", date => {
    expect(canonicalSpecialHours({ [date]: closed })).toBeUndefined();
  });
  it("rejects equal times, too many periods, unknown fields and invalid notes", () => {
    expect(canonicalSpecialHours({ "2026-12-25": open("09:00", "09:00") })).toBeUndefined();
    expect(canonicalSpecialHours({ "2026-12-25": { closed: false, blocks: [
      { open: "09:00", close: "10:00" }, { open: "11:00", close: "12:00" }, { open: "13:00", close: "14:00" },
    ] } })).toBeUndefined();
    expect(canonicalSpecialHours({ "2026-12-25": { ...closed, unknown: true } })).toBeUndefined();
    expect(canonicalSpecialHours({ "2026-12-25": { ...closed, note: "x".repeat(101) } })).toBeUndefined();
  });
});
