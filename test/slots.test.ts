import { DateTime } from "luxon";
import { describe, expect, it } from "vitest";

import { clashes, describe as say, freeSlots } from "../src/main/slots";
import { CONVERSE_SPECS, SPECS } from "../src/main/tools";

const TZ = "Asia/Jerusalem";
const at = (iso: string, zone = TZ) => DateTime.fromISO(iso, { zone }).toMillis();
const base = {
  minutes: 45,
  gap: 15,
  tz: TZ,
  workDays: [0, 1, 2, 3, 4],
  workStart: 9 * 60,
  workEnd: 18 * 60,
  max: 4,
  now: at("2026-10-25T08:00"),
  busy: [],
};

describe("free slots", () => {
  it("skips busy time plus the gap, and takes different days first", () => {
    const s = freeSlots({ ...base, from: "2026-10-25", to: "2026-10-26", busy: [{ start: at("2026-10-25T09:00"), end: at("2026-10-25T10:00") }] });
    const when = s.map((x) => say(x, TZ));
    // Sunday 25th: 09:00–10:00 busy + 15 min gap → 10:15; Monday 26th: from 09:00
    expect(when[0]).toBe("Sunday 25 October 2026, 10:15–11:00");
    expect(when[1]).toBe("Sunday 25 October 2026, 12:00–12:45");
    expect(when).toContain("Monday 26 October 2026, 09:00–09:45");
    expect(s).toHaveLength(4);
  });

  it("leaves out the weekend and the past", () => {
    const s = freeSlots({ ...base, from: "2026-10-23", to: "2026-10-24", now: at("2026-10-23T08:00") });
    expect(s).toEqual([]); // Friday and Saturday
    const today = freeSlots({ ...base, from: "2026-10-25", to: "2026-10-25", now: at("2026-10-25T17:10") });
    expect(today).toEqual([]); // 17:30 + 45 min passes 18:00
  });

  it("fits the other side's hours abroad", () => {
    const s = freeSlots({ ...base, from: "2026-10-26", to: "2026-10-26", theirZone: "America/New_York", max: 1 });
    // 26 Oct: Israel is back on winter time (UTC+2), New York still on summer time (UTC-4): 09:00 there = 15:00 here
    expect(say(s[0], TZ)).toBe("Monday 26 October 2026, 15:00–15:45");
    expect(say(s[0], "America/New_York")).toBe("Monday 26 October 2026, 09:00–09:45");
  });

  it("honours part of day and earliest", () => {
    const s = freeSlots({ ...base, from: "2026-10-26", to: "2026-10-26", partOfDay: "afternoon", max: 1 });
    expect(say(s[0], TZ)).toBe("Monday 26 October 2026, 12:00–12:45");
    const e = freeSlots({ ...base, from: "2026-10-26", to: "2026-10-26", earliest: "14:30", max: 1 });
    expect(say(e[0], TZ)).toBe("Monday 26 October 2026, 14:30–15:15");
  });
});

describe("any day, any hour (AI conversations)", () => {
  it("finds a Friday morning, which work days leave out", () => {
    const q = { ...base, from: "2026-10-23", to: "2026-10-23", now: at("2026-10-22T08:00") };
    expect(freeSlots(q)).toEqual([]);
    const s = freeSlots({ ...q, anyHours: true, earliest: "09:00", max: 1 });
    expect(say(s[0], TZ)).toBe("Friday 23 October 2026, 09:00–09:45");
  });
  it("stays between 07:00 and 22:00 unless asked for other times", () => {
    const s = freeSlots({ ...base, from: "2026-10-23", to: "2026-10-24", now: at("2026-10-22T08:00"), anyHours: true, max: 10, minutes: 60 });
    expect(s.length).toBeGreaterThan(0);
    for (const x of s) {
      const a = DateTime.fromMillis(x.start, { zone: TZ });
      const b = DateTime.fromMillis(x.end, { zone: TZ });
      expect(a.hour * 60 + a.minute).toBeGreaterThanOrEqual(7 * 60);
      expect(b.hour * 60 + b.minute).toBeLessThanOrEqual(22 * 60);
    }
  });
  it("finds what clashes with a time, but not what ends as it starts", () => {
    const busy = [
      { start: at("2026-10-23T09:00"), end: at("2026-10-23T10:00") },
      { start: at("2026-10-23T10:30"), end: at("2026-10-23T11:30") },
    ];
    expect(clashes(busy, at("2026-10-23T10:00"), at("2026-10-23T11:00"))).toEqual([busy[1]]);
    expect(clashes(busy, at("2026-10-23T11:30"), at("2026-10-23T12:00"))).toEqual([]);
  });
  it("conversations get the calendar, never contacts or files", () => {
    const names = CONVERSE_SPECS.map((s) => s.name);
    expect(names).toEqual(expect.arrayContaining(["find_free_time", "check_time", "whats_on", "find_meeting", "meeting_details", "convert_time"]));
    expect(names).not.toContain("find_contact");
    expect(names).not.toContain("find_files");
    expect(SPECS.map((s) => s.name)).toContain("check_time");
  });
});
