import { describe, expect, it } from "vitest";

import { MAX_MESSAGE, SumAi, SumChat, SumInput, chatKey, estimateLeftMs, hhmm, isSummaryPreview, lastRunLine, parseHhmm, pickUnread, sentWithin, summaryMessages, validateTimes } from "../src/shared/summary";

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

const chat = (name: string, o: Partial<SumChat> = {}): SumChat => ({ chat: name, isGroup: false, phone: "", count: 1, skipped: 0, messages: [], lastId: `${name}-last`, ...o });
const input = (chats: SumChat[], stillUnread: string[] = []): SumInput => ({ chats, stillUnread, startedAt: at(20, 13, 0) });

/** the left-to-right mark that keeps a line (and a Hebrew name in a list) in order */
const L = "\u200e";

describe("AI summary: the message", () => {
  it("builds the two parts with links and counts", () => {
    const i = input(
      [
        chat("Dan Amir", { phone: "972501234567", count: 3 }),
        chat("Board 2027", { isGroup: true, count: 42 }),
        chat("Building residents", { isGroup: true, count: 300, skipped: 18 }),
      ],
      ["Mum", "Parents of 3B"],
    );
    const ai: SumAi = {
      people: [{ chat: "Dan Amir", summary: "wants to move Thursday's call to 16:00, asks you to confirm." }],
      groups: [
        { chat: "Board 2027", forYou: "Ehud needs the Q4 deck by Monday", other: ["venue vote closes tomorrow", "new member Noa joined"] },
        { chat: "Building residents", forYou: "", other: ["water off Tuesday 9–12"] },
      ],
    };
    expect(summaryMessages(i, ai)).toEqual([
      [
        "*WhatsApp summary · 13:00, Sun 20 Dec*",
        "",
        "*People*",
        `${L}• *Dan Amir* (3) – wants to move Thursday's call to 16:00, asks you to confirm. wa.me/972501234567`,
        "",
        "*Groups*",
        `${L}• *Board 2027* (42) – For you: Ehud needs the Q4 deck by Monday. Other discussions: venue vote closes tomorrow, new member Noa joined.`,
        "",
        `${L}• *Building residents* (318, newest 300 read) – Other discussions: water off Tuesday 9–12.`,
        "",
        `Still unread from earlier: Mum${L}, Parents of 3B${L}`,
      ].join("\n"),
    ]);
  });

  it("names the chats it couldn't read, and those it read but couldn't mark unread again", () => {
    const i = { ...input([chat("Dan Amir")], ["Mum"]), couldntRead: ["Firefly 9739 2026"], leftRead: ["Hamevasser {Reunion}"] };
    const text = summaryMessages(i, { people: [{ chat: "Dan Amir", summary: "hi" }], groups: [] })[0];
    expect(text.split("\n").slice(-4)).toEqual([
      "",
      `Still unread from earlier: Mum${L}`,
      `Couldn't read (open it to check): Firefly 9739 2026${L}`,
      `Read but couldn't mark unread again: Hamevasser Reunion${L}`,
    ]);
  });

  it("keeps a line that starts with a Hebrew name left to right", () => {
    const out = summaryMessages(input([chat("פורום קשרי משקיעים", { isGroup: true, count: 4 })], ["עדכונים ROOMS", "Liness"]), {
      people: [],
      groups: [{ chat: "פורום קשרי משקיעים", forYou: "", other: ["new podcast episode"] }],
    })[0];
    expect(out).toContain(`\n${L}• *פורום קשרי משקיעים* (4) – Other discussions: new podcast episode.`);
    expect(out).toContain(`Still unread from earlier: עדכונים ROOMS${L}, Liness${L}`);
  });

  it("puts groups with something for you first", () => {
    const i = input([chat("Quiet", { isGroup: true }), chat("Loud", { isGroup: true })]);
    const out = summaryMessages(i, { people: [], groups: [{ chat: "Quiet", forYou: "", other: ["lunch"] }, { chat: "Loud", forYou: "Dan asked you", other: [] }] })[0];
    expect(out.indexOf("*Loud*")).toBeLessThan(out.indexOf("*Quiet*"));
    expect(out).toContain(`${L}• *Loud* (1) – For you: Dan asked you.`);
    expect(out).not.toContain("*People*");
  });

  it("still lists a chat the AI left out, and ignores one it made up", () => {
    const out = summaryMessages(input([chat("Yael", { count: 2 }), chat("Board", { isGroup: true, count: 5 })]), {
      people: [{ chat: "Somebody else", summary: "invented" }],
      groups: [{ chat: "board", forYou: "", other: [] }],
    })[0];
    expect(out).toContain(`${L}• *Yael* (2) – 2 new messages`);
    expect(out).toContain(`${L}• *Board* (5) – 5 new messages`);
    expect(out).not.toContain("invented");
  });

  it("removes { and } and keeps each chat on one line", () => {
    const out = summaryMessages(input([chat("Dan", { phone: "" })]), { people: [{ chat: "Dan", summary: "use {x}\nnow" }], groups: [] })[0];
    expect(out).toContain(`${L}• *Dan* (1) – use x now.`);
    expect(out).not.toMatch(/[{}]/);
  });

  it("doesn't put a full stop after a question", () => {
    const out = summaryMessages(input([chat("G", { isGroup: true })]), { people: [], groups: [{ chat: "G", forYou: "can you send the deck?", other: ["who's in?"] }] })[0];
    expect(out).toContain(`${L}• *G* (1) – For you: can you send the deck? Other discussions: who's in?`);
    expect(out).not.toContain("?.");
  });

  it("links only people with a phone number", () => {
    const out = summaryMessages(input([chat("Dan", { phone: "12" }), chat("G", { isGroup: true, phone: "972501234567" })]), { people: [], groups: [] })[0];
    expect(out).not.toContain("wa.me");
  });

  it("sends nothing when no chat has anything new", () => {
    expect(summaryMessages(input([], ["Mum"]), { people: [], groups: [] })).toEqual([]);
  });

  it("splits a long summary between chats", () => {
    const chats = Array.from({ length: 200 }, (_, n) => chat(`Person ${n}`));
    const people = chats.map((c) => ({ chat: c.chat, summary: "x".repeat(400) }));
    const parts = summaryMessages(input(chats), { people, groups: [] });
    expect(parts.length).toBeGreaterThan(1);
    parts.forEach((p, n) => {
      expect(p.length).toBeLessThanOrEqual(MAX_MESSAGE);
      expect(p.startsWith(`*WhatsApp summary · 13:00, Sun 20 Dec (${n + 1}/${parts.length})*`)).toBe(true);
    });
    const lines = parts.join("\n").split("\n").filter((l) => l.startsWith(`${L}• `));
    expect(lines).toHaveLength(200);
    lines.forEach((l) => expect(l).toMatch(/^\u200e• \*Person \d+\* \(1\) – x{400}\.$/));
  });

  it("knows a summary in a chat-list preview", () => {
    expect(isSummaryPreview("WhatsApp summary · 13:00, Sun 20 Dec")).toBe(true);
    expect(isSummaryPreview("\u200e*WhatsApp summary · 13:00, Sun 20 Dec*")).toBe(true);
    expect(isSummaryPreview("Re: WhatsApp summary")).toBe(false);
  });
});

describe("pickUnread", () => {
  it("keeps the newest messages up to the cap and counts the rest as skipped", () => {
    const fresh = Array.from({ length: 310 }, (_, i) => i);
    expect(pickUnread(fresh, null, 300)).toEqual({ picked: fresh.slice(10), skipped: 10 });
  });

  it("counts unread messages that weren't loaded as skipped", () => {
    expect(pickUnread([1, 2, 3, 4, 5], 12, 300)).toEqual({ picked: [1, 2, 3, 4, 5], skipped: 7 });
  });

  it("skips nothing when all the unread ones were read", () => {
    expect(pickUnread([1, 2], 2, 300)).toEqual({ picked: [1, 2], skipped: 0 });
  });
});

describe("sentWithin", () => {
  const now = new Date(2026, 11, 20, 13, 1, 30);
  const m = (o: Partial<{ me: boolean; text: string; time: string; date: string }>) => ({ me: true, text: "WhatsApp summary · 13:00, Sun 20 Dec\n\nPeople", time: "13:00, 20/12/2026", date: "2026-12-20", ...o });

  it("sees a summary he sent in the last 2 minutes", () => {
    expect(sentWithin(m({}), now, 2)).toBe(true);
  });

  it("ignores an older one, one from another day, someone else's, or another message", () => {
    expect(sentWithin(m({ time: "12:58, 20/12/2026" }), now, 2)).toBe(false);
    expect(sentWithin(m({ date: "2026-12-19", time: "13:00, 19/12/2026" }), now, 2)).toBe(false);
    expect(sentWithin(m({ me: false }), now, 2)).toBe(false);
    expect(sentWithin(m({ text: "notes" }), now, 2)).toBe(false);
  });

  it("takes a time without a date as today's", () => {
    expect(sentWithin(m({ time: "13:00", date: undefined }), now, 2)).toBe(true);
  });
});
