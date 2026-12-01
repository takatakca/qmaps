import { describe, expect, it } from "vitest";
import {
  formatDateKey,
  getHoursForDate,
  isOpenAtWithSpecialHours,
  parseSpecialHours,
  parseWeeklyHours,
  type WeeklyHours,
} from "@/lib/businessHours";

const baseWeek = (): WeeklyHours =>
  parseWeeklyHours({
    monday: { closed: false, blocks: [{ open: "09:00", close: "17:00" }] },
    tuesday: { closed: false, blocks: [{ open: "09:00", close: "17:00" }] },
    wednesday: { closed: false, blocks: [{ open: "09:00", close: "17:00" }] },
    thursday: { closed: false, blocks: [{ open: "09:00", close: "17:00" }] },
    friday: { closed: false, blocks: [{ open: "09:00", close: "17:00" }] },
    saturday: { closed: true, blocks: [] },
    sunday: { closed: true, blocks: [] },
  })!;

describe("special hours", () => {
  it("formatDateKey produces YYYY-MM-DD", () => {
    expect(formatDateKey(new Date("2026-12-25T10:00:00-05:00"))).toBe("2026-12-25");
  });

  it("uses the Québec holiday date before midnight even after midnight UTC", () => {
    const beforeLocalMidnight = new Date("2026-12-26T02:00:00Z");
    const holidays = parseSpecialHours({ "2026-12-25": { closed: true, note: "Noël" } });
    expect(formatDateKey(beforeLocalMidnight)).toBe("2026-12-25");
    expect(getHoursForDate(baseWeek(), holidays, beforeLocalMidnight)).toEqual({ day: holidays!["2026-12-25"], isSpecial: true });
  });

  it("parses valid special hours and rejects bad keys", () => {
    const parsed = parseSpecialHours({
      "2026-12-25": { closed: true, blocks: [], note: "Noël" },
      "bad-key": { closed: true },
      "2026-12-24": { closed: false, blocks: [{ open: "10:00", close: "15:00" }] },
    });
    expect(parsed).not.toBeNull();
    expect(parsed!["2026-12-25"].closed).toBe(true);
    expect(parsed!["2026-12-25"].note).toBe("Noël");
    expect(parsed!["2026-12-24"].blocks).toHaveLength(1);
    expect((parsed)["bad-key"]).toBeUndefined();
  });

  it("returns null for empty/invalid input", () => {
    expect(parseSpecialHours(null)).toBeNull();
    expect(parseSpecialHours({})).toBeNull();
    expect(parseSpecialHours({ "bad": {} })).toBeNull();
  });

  it("special closed overrides normally open day", () => {
    const week = baseWeek();
    const special = parseSpecialHours({
      "2026-12-25": { closed: true, blocks: [] },
    });
    // Friday Dec 25, 2026 — normally open
    const date = new Date("2026-12-25T12:00:00-05:00");
    expect(isOpenAtWithSpecialHours(week, special, date)).toBe(false);
  });

  it("special open overrides normally closed day", () => {
    const week = baseWeek();
    const special = parseSpecialHours({
      "2026-12-26": { closed: false, blocks: [{ open: "10:00", close: "14:00" }] },
    });
    // Saturday Dec 26, 2026 — normally closed
    const date = new Date("2026-12-26T12:00:00-05:00");
    expect(isOpenAtWithSpecialHours(week, special, date)).toBe(true);
  });

  it("getHoursForDate falls back to weekly when no special", () => {
    const week = baseWeek();
    const res = getHoursForDate(week, null, new Date("2026-12-21T10:00:00-05:00")); // Monday
    expect(res.isSpecial).toBe(false);
    expect(res.day?.closed).toBe(false);
  });

  it("uses the prior night's dated hours across a year boundary and honours a holiday closure", () => {
    const night = { closed: false, blocks: [{ open: "16:00", close: "03:00" }] };
    const special = parseSpecialHours({ "2026-12-31": night });
    const afterMidnight = new Date("2027-01-01T02:30:00-05:00");
    expect(isOpenAtWithSpecialHours(null, special, afterMidnight)).toBe(true);
    const holiday = { ...special, "2027-01-01": { closed: true, blocks: [] } };
    expect(isOpenAtWithSpecialHours(null, holiday, afterMidnight)).toBe(false);
    expect(isOpenAtWithSpecialHours(null, special, new Date("2027-01-01T03:00:00-05:00"))).toBe(false);
  });

  it("invalid block times are filtered out", () => {
    const parsed = parseSpecialHours({
      "2026-12-24": { closed: false, blocks: [{ open: "bad", close: "15:00" }] },
    });
    expect(parsed!["2026-12-24"].closed).toBe(true);
  });
});
