import { describe, expect, it } from "vitest";

import { chatKey, estimateLeftMs, hhmm, lastRunLine, parseHhmm, validateTimes } from "../src/shared/summary";

const at = (d: number, h: number, m: number) => new Date(2026, 11, d, h, m).getTime();

describe("AI summary: times", () => {
  it("accepts 1 to 8 different times", () => {
    expect(validateTimes([480, 780, 1080])).toBeNull();
    expect(validateTimes([0])).toBeNull();
    expect(validateTimes([0, 60, 120, 180, 240, 300, 360, 420])).toBeNull();
  });
  it("refuses none or more than 8", () => {
    expect(validateTimes([])).toBe("Choose from 1 to 8 times a day.");
    expect(validateTimes([0, 60, 120, 180, 240, 300, 360, 420, 480])).toBe("Choose from 1 to 8 times a day.");
  });
  it("refuses the same time twice", () => {
    expect(validateTimes([480, 480])).toBe("Two of the times are the same.");
  });
  it("refuses a time that isn't a minute of the day", () => {
    expect(validateTimes([1440])).toBe("A time isn't valid.");
    expect(validateTimes([1.5])).toBe("A time isn't valid.");
    expect(validateTimes([-1])).toBe("A time isn't valid.");
  });
  it("writes and reads 24-hour times", () => {
    expect(hhmm(65)).toBe("01:05");
    expect(hhmm(1080)).toBe("18:00");
    expect(parseHhmm("8:05")).toBe(485);
    expect(parseHhmm("18:00")).toBe(1080);
    expect(parseHhmm("24:00")).toBeNull();
    expect(parseHhmm("12:60")).toBeNull();
    expect(parseHhmm("")).toBeNull();
  });
});

describe("AI summary: chat names", () => {
  it("is the same chat however WhatsApp writes its name", () => {
    expect(chatKey("\u200fBoard 2027 ")).toBe("board 2027");
    expect(chatKey("Dan Amir")).toBe(chatKey("dan amir"));
  });
});

describe("AI summary: time left", () => {
  it("can't tell before the first chat is done", () => {
    expect(estimateLeftMs([], [1])).toBeNull();
  });
  it("goes by the time per chat so far", () => {
    expect(estimateLeftMs([{ ms: 2000, count: 0 }], [0, 0])).toBe(4000);
    expect(estimateLeftMs([{ ms: 2000, count: 0 }], [])).toBe(0);
  });
  it("counts a busy chat as more", () => {
    // weight 1 + 50/50 = 2: one quiet chat took 2 s, so a 50-message one takes 4 s
    expect(estimateLeftMs([{ ms: 2000, count: 0 }], [50])).toBe(4000);
  });
});

describe("AI summary: the last run", () => {
  it("says when there hasn't been one", () => {
    expect(lastRunLine(null, at(20, 15, 0))).toBe("Not yet");
  });
  it("says when and how many chats", () => {
    expect(lastRunLine({ at: at(20, 13, 2), chats: 12 }, at(20, 15, 0))).toBe("13:02 today · 12 chats");
    expect(lastRunLine({ at: at(20, 13, 2), chats: 1 }, at(20, 15, 0))).toBe("13:02 today · 1 chat");
  });
  it("says what went wrong instead of the count", () => {
    expect(lastRunLine({ at: at(19, 13, 2), chats: 0, error: "Stopped" }, at(20, 15, 0))).toBe("13:02 yesterday · Stopped");
  });
  it("names the day for older runs", () => {
    expect(lastRunLine({ at: at(13, 13, 2), chats: 3 }, at(20, 15, 0))).toBe("Sun 13 Dec 13:02 · 3 chats");
  });
});
