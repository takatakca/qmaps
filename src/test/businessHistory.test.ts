import { describe, expect, it, vi } from "vitest";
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
  it.each([999, new Date().getFullYear() + 1, 1985.5, "1985", Number.NaN])("rejects invalid founding year %s", year => {
    expect(canonicalBusinessHistory(year as number, null)).toBeUndefined();
  });
  it("rejects forbidden control characters but allows line breaks and tabs", () => {
    expect(canonicalBusinessHistory(null, "Ligne 1\nLigne 2\t")).not.toBeUndefined();
    expect(canonicalBusinessHistory(null, "texte\u0001interdit")).toBeUndefined();
  });
  it("validates edits and preserves an exact unchanged legacy field", () => {
    const legacy = { founding_year: 9999, business_history: "Récit\u0001 hérité" };
    expect(canonicalBusinessHistory(1985, legacy.business_history, legacy)).toEqual({ ...legacy, founding_year: 1985 });
    expect(canonicalBusinessHistory(9999, "Récit corrigé", legacy)).toEqual({ ...legacy, business_history: "Récit corrigé" });
    expect(canonicalBusinessHistory(9998, "Récit corrigé", legacy)).toBeUndefined();
    expect(canonicalBusinessHistory(1985, legacy.business_history + " modifié", legacy)).toBeUndefined();
    expect(canonicalBusinessHistory(1985, "Récit corrigé", { ...legacy, business_history: "récit\0" })).toBeUndefined();
  });

  it("accepts the new founding year without reloading the API module", async () => {
    vi.setSystemTime(new Date(2026, 11, 31, 23, 59));
    vi.resetModules();
    try {
      const { canonicalBusinessHistory: validate } = await import("../../server/history.mjs");
      expect(validate(2027, null)).toBeUndefined();
      expect(validate(2026, null)).toEqual({ founding_year: 2026, business_history: null });

      vi.setSystemTime(new Date(2027, 0, 1));
      expect(validate(2027, null)).toEqual({ founding_year: 2027, business_history: null });
      expect(validate(2028, null)).toBeUndefined();
      expect(validate(1985, null)).toEqual({ founding_year: 1985, business_history: null });
      const legacy = { founding_year: 9999, business_history: "Récit Classic\u0001" };
      expect(validate(9999, "Récit corrigé", legacy)).toEqual({ ...legacy, business_history: "Récit corrigé" });
    } finally {
      vi.useRealTimers();
    }
  });
});
