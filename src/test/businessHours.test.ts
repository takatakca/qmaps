import { describe, expect, it } from "vitest";
import {
  defaultWeeklyHours,
  emptyWeeklyHours,
  formatDayHours,
  getReviewRatingDistribution,
  isOpenAt,
  isOpenAtWithSpecialHours,
  isValidBlock,
  parseWeeklyHours,
  timeToMinutes,
} from "@/lib/businessHours";

// All fixtures below fall in April, when Québec uses UTC−04.
const at = (iso: string) => new Date(`${iso}-04:00`);

describe("businessHours", () => {
  it("validates HH:MM blocks", () => {
    expect(isValidBlock({ open: "09:00", close: "17:00" })).toBe(true);
    expect(isValidBlock({ open: "17:00", close: "09:00" })).toBe(true);
    expect(isValidBlock({ open: "09:00", close: "09:00" })).toBe(false);
    expect(isValidBlock({ open: "9:00", close: "17:00" })).toBe(false);
    expect(isValidBlock({ open: "25:00", close: "26:00" })).toBe(false);
  });

  it("converts time to minutes", () => {
    expect(timeToMinutes("00:00")).toBe(0);
    expect(timeToMinutes("09:30")).toBe(570);
    expect(timeToMinutes("23:59")).toBe(23 * 60 + 59);
    expect(Number.isNaN(timeToMinutes("bad"))).toBe(true);
  });

  it("parses a valid weekly JSON shape", () => {
    const week = parseWeeklyHours({
      monday: { closed: false, blocks: [{ open: "09:00", close: "17:00" }] },
      sunday: { closed: true, blocks: [] },
    });
    expect(week).not.toBeNull();
    expect(week!.monday.closed).toBe(false);
    expect(week!.monday.blocks).toHaveLength(1);
    expect(week!.sunday.closed).toBe(true);
    // Days not provided default to closed.
    expect(week!.friday.closed).toBe(true);
  });

  it("rejects junk shapes", () => {
    expect(parseWeeklyHours(null)).toBeNull();
    expect(parseWeeklyHours("9-5")).toBeNull();
    expect(parseWeeklyHours({ foo: "bar" })).toBeNull();
  });

  it("isOpenAt: normal open day", () => {
    const week = defaultWeeklyHours();
    // 2024-04-15 was a Monday at 10:00 local time.
    expect(isOpenAt(week, at("2024-04-15T10:00:00"))).toBe(true);
  });

  it("isOpenAt: closed day", () => {
    const week = defaultWeeklyHours();
    expect(isOpenAt(week, at("2024-04-14T10:00:00"))).toBe(false); // Sunday
  });

  it("isOpenAt: before opening / after closing", () => {
    const week = defaultWeeklyHours();
    expect(isOpenAt(week, at("2024-04-15T08:59:00"))).toBe(false);
    expect(isOpenAt(week, at("2024-04-15T17:00:00"))).toBe(false); // close is exclusive
    expect(isOpenAt(week, at("2024-04-15T16:59:00"))).toBe(true);
  });

  it("isOpenAt: split shift", () => {
    const week = emptyWeeklyHours();
    week.monday = {
      closed: false,
      blocks: [
        { open: "09:00", close: "12:00" },
        { open: "14:00", close: "18:00" },
      ],
    };
    expect(isOpenAt(week, at("2024-04-15T11:30:00"))).toBe(true);
    expect(isOpenAt(week, at("2024-04-15T13:00:00"))).toBe(false);
    expect(isOpenAt(week, at("2024-04-15T15:00:00"))).toBe(true);
  });

  it("keeps a Sunday evening service open into Monday, until the closing minute", () => {
    const week = emptyWeeklyHours();
    week.sunday = { closed: false, blocks: [{ open: "16:00", close: "03:00" }] };
    expect(formatDayHours(week.sunday)).toBe("16:00 – 03:00 (lendemain)");
    for (const time of ["2024-04-14T16:00", "2024-04-14T23:59", "2024-04-15T00:00", "2024-04-15T02:59"]) {
      expect(isOpenAt(week, at(time))).toBe(true);
    }
    for (const time of ["2024-04-14T02:00", "2024-04-14T15:59", "2024-04-15T03:00"]) {
      expect(isOpenAt(week, at(time))).toBe(false);
    }
  });

  it("keeps a weekly overnight service open into the next civil day when no exception overrides it", () => {
    const week = emptyWeeklyHours();
    week.sunday = { closed: false, blocks: [{ open: "16:00", close: "03:00" }] };
    expect(isOpenAtWithSpecialHours(week, null, at("2024-04-15T00:30"))).toBe(true);
  });

  it("applies a dated overnight exception and keeps it open after midnight", () => {
    const week = emptyWeeklyHours();
    const special = { "2024-04-14": { closed: false, blocks: [{ open: "18:00", close: "02:00" }] } };
    expect(isOpenAtWithSpecialHours(week, special, at("2024-04-14T23:59"))).toBe(true);
    expect(isOpenAtWithSpecialHours(week, special, at("2024-04-15T01:59"))).toBe(true);
    expect(isOpenAtWithSpecialHours(week, special, at("2024-04-15T02:00"))).toBe(false);
  });

  it("lets a closed special date override a normally open weekly day", () => {
    const week = defaultWeeklyHours();
    const special = { "2024-04-15": { closed: true, blocks: [] } };
    expect(isOpenAtWithSpecialHours(week, special, at("2024-04-15T10:00"))).toBe(false);
  });

  it("isOpenAt: missing hours fallback (empty week is closed everywhere)", () => {
    const week = emptyWeeklyHours();
    expect(isOpenAt(week, at("2024-04-15T10:00:00"))).toBe(false);
  });

  it("formatDayHours renders Fermé and time blocks", () => {
    expect(formatDayHours({ closed: true, blocks: [] })).toBe("Fermé");
    expect(
      formatDayHours({
        closed: false,
        blocks: [
          { open: "09:00", close: "12:00" },
          { open: "14:00", close: "18:00" },
        ],
      }),
    ).toBe("09:00 – 12:00, 14:00 – 18:00");
  });
});

describe("getReviewRatingDistribution", () => {
  it("handles empty reviews", () => {
    const d = getReviewRatingDistribution([]);
    expect(d.total).toBe(0);
    expect(d.counts).toEqual({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 });
    expect(d.percentages[5]).toBe(0);
  });

  it("counts and percentages add up", () => {
    const d = getReviewRatingDistribution([
      { rating: 5 },
      { rating: 5 },
      { rating: 4 },
      { rating: 1 },
      { rating: null },
      null,
    ]);
    expect(d.total).toBe(4);
    expect(d.counts[5]).toBe(2);
    expect(d.counts[4]).toBe(1);
    expect(d.counts[1]).toBe(1);
    expect(d.percentages[5]).toBe(50);
  });
});
