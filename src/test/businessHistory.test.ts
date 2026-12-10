import { describe, expect, it } from "vitest";
import { canonicalBusinessHistory } from "../../server/history.mjs";

describe("canonicalBusinessHistory", () => {
  it("accepts an optional founding year and nullable story", () => {
    expect(canonicalBusinessHistory(null, null)).toEqual({ founding_year: null, business_history: null });
    expect(canonicalBusinessHistory(1985, "Fondé à Montréal.")).toEqual({
      founding_year: 1985, business_history: "Fondé à Montréal.",
    });
  });
  it("preserves existing whitespace and multiline text for exact round trips", () => {
    expect(canonicalBusinessHistory(2001, "  Histoire\nDepuis 2001  ")?.business_history).toBe("  Histoire\nDepuis 2001  ");
    expect(canonicalBusinessHistory(null, "   ")?.business_history).toBe("   ");
  });
  it("accepts the 2000 character boundary and rejects longer text", () => {
    expect(canonicalBusinessHistory(null, "é".repeat(2000))).not.toBeUndefined();
    expect(canonicalBusinessHistory(null, "é".repeat(2001))).toBeUndefined();
  });
  it.each([999, 2027, 1985.5, "1985", Number.NaN])("rejects invalid founding year %s", year => {
    expect(canonicalBusinessHistory(year as number, null)).toBeUndefined();
  });
  it("rejects forbidden control characters but allows line breaks and tabs", () => {
    expect(canonicalBusinessHistory(null, "Ligne 1\nLigne 2\t")).not.toBeUndefined();
    expect(canonicalBusinessHistory(null, "texte\u0001interdit")).toBeUndefined();
  });
});
