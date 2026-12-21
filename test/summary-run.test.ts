import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { getPath: () => "." }, safeStorage: {} }));
import { collect, runSummary } from "../src/main/summary-run";
import { Settings, defaultSettings, mergeSettings } from "../src/main/settings";
import { BgChat, BgMsg } from "../src/shared/bg";
import type { SumInput } from "../src/shared/summary";

const ME = "972500000001@c.us";
const ME_LID = "111@lid";
const DAN = "972501234567@c.us";
const YAEL = "972521112233@c.us";
const BOARD = "120363001@g.us";
const OLD = "120363002@g.us";
const SUMS = "120363999@g.us";
const ASSIST = "120363888@g.us";
const me = { pn: ME, lid: ME_LID, first: "Alex" };

const chat = (id: string, name: string, unread: number, o: Partial<BgChat> = {}): BgChat => ({ id, name, isGroup: id.endsWith("@g.us"), unread, archived: false, muted: false, pinned: false, ephemeral: false, t: 0, phone: id.endsWith("@c.us") ? id.split("@")[0] : "", ...o });
let n = 0;
const msg = (chatId: string, text: string, o: Partial<BgMsg> = {}): BgMsg => ({ id: `false_${chatId}_M${++n}`, chatId, fromMe: false, sender: chatId, senderName: "", t: 1_700_000_000_000 + n * 1000, kind: "text", text, quotedId: "", forwarded: false, mentions: [], edited: false, viewOnce: false, ...o });

class FakeReader {
  chats: BgChat[] = [];
  msgs: Record<string, BgMsg[]> = {};
  members: Record<string, string[]> = { [SUMS]: [ME], [ASSIST]: [ME_LID] };
  sent: { chatId: string; text: string }[] = [];
  unread: string[] = [];
  descriptions: { chatId: string; text: string }[] = [];
  created: string[] = [];
  async call<T>(op: string, ...args: any[]): Promise<T> {
    switch (op) {
      case "chats":
        return this.chats as T;
      case "messages": {
        const list = this.msgs[args[0]] ?? [];
        return list.filter((m) => m.t > (args[1]?.sinceMs ?? 0)).slice(-(args[1]?.max ?? 300)) as T;
      }
      case "participants":
        return (this.members[args[0]] ?? []) as T;
      case "me":
        return { pn: ME, lid: ME_LID } as T;
      case "sendText":
      {
        const id = `true_${args[0]}_S${++n}`;
        this.sent.push({ chatId: args[0], text: args[1] });
        (this.msgs[args[0]] ??= []).push(msg(args[0], args[1], { fromMe: true, t: Date.now(), id }));
        return id as T;
      }
      case "markUnread":
        this.unread.push(args[0]);
        return true as T;
      case "setDescription":
        this.descriptions.push({ chatId: args[0], text: args[1] });
        return true as T;
      case "createGroup": {
        const id = "120363555@g.us";
        this.chats.push(chat(id, args[0], 0));
        this.members[id] = [ME];
        this.created.push(args[0]);
        return id as T;
      }
    }
    throw new Error(op);
  }
}

let r: FakeReader;
let settings: Settings;
beforeEach(() => {
  r = new FakeReader();
  r.chats = [
    chat(DAN, "Dan Amir", 2),
    chat(BOARD, "Board", 1),
    chat(OLD, "Old group", 3, { archived: true }),
    chat(YAEL, "Yael", -1),
    chat(ME, "Alex Stone (You)", 1),
    chat(SUMS, "Summaries", 1),
    chat(ASSIST, "Edith", 1),
    chat("1203630099@newsletter", "A channel", 5),
  ];
  r.msgs = {
    [DAN]: [msg(DAN, "seen before 1"), msg(DAN, "seen before 2"), msg(DAN, "are you free at 5?"), msg(DAN, "or 6?")],
    [BOARD]: [msg(BOARD, "@Alex please review", { mentions: [ME_LID], senderName: "Ehud", sender: "972500000009@c.us" })],
    [OLD]: [msg(OLD, "old")],
    [YAEL]: [msg(YAEL, "ok")],
    [ME]: [msg(ME, "note to self", { fromMe: true })],
    [SUMS]: [],
    [ASSIST]: [msg(ASSIST, "question", { fromMe: true })],
  };
  settings = mergeSettings(defaultSettings("C:/nowhere"), {});
  settings = mergeSettings(settings, { summary: { ...settings.summary, enabled: true, groupId: SUMS }, assistant: { ...settings.assistant, groupId: ASSIST } });
});

describe("collect", () => {
  it("reads unread chats only: not archived, not his own, not the summaries or assistant group, not channels", async () => {
    const c = await collect(r, settings.summary, me, new Set([SUMS, ASSIST]));
    expect(c.chats.map((x) => x.chat)).toEqual(["Dan Amir", "Board"]);
    expect(c.stillUnread).toEqual(["Yael"]);
  });
  it("the unread messages, with two earlier ones for a person, and the phone", async () => {
    const c = await collect(r, settings.summary, me, new Set());
    const dan = c.chats.find((x) => x.chat === "Dan Amir")!;
    expect(dan.messages.map((m) => m.text)).toEqual(["are you free at 5?", "or 6?"]);
    expect(dan.earlier!.map((m) => m.text)).toEqual(["seen before 1", "seen before 2"]);
    expect(dan).toMatchObject({ isGroup: false, phone: "972501234567", count: 2, skipped: 0, lastId: r.msgs[DAN][3].id });
    expect(c.bookmarks[DAN]).toBe(r.msgs[DAN][3].id);
  });
  it("a mention of him is for him, and groups get no earlier messages", async () => {
    const c = await collect(r, settings.summary, me, new Set());
    const b = c.chats.find((x) => x.chat === "Board")!;
    expect(b.messages[0]).toMatchObject({ forMe: true, from: "Ehud" });
    expect(b.earlier).toBeUndefined();
  });
  it("a reply to his message is for him", async () => {
    const mine = msg(BOARD, "my idea", { fromMe: true, id: "true_120363001@g.us_MINE" });
    r.msgs[BOARD] = [mine, msg(BOARD, "good idea", { quotedId: "MINE", senderName: "Dana" })];
    const c = await collect(r, settings.summary, me, new Set());
    expect(c.chats.find((x) => x.chat === "Board")!.messages[0]).toMatchObject({ text: "good idea", forMe: true });
  });
  it("the bookmark: only what came after it", async () => {
    const s = { ...settings.summary, bookmarks: { [DAN]: r.msgs[DAN][2].id } };
    const c = await collect(r, s, me, new Set());
    expect(c.chats.find((x) => x.chat === "Dan Amir")!.messages.map((m) => m.text)).toEqual(["or 6?"]);
  });
  it("at most 300 messages, the rest counted as skipped", async () => {
    r.msgs[DAN] = Array.from({ length: 350 }, (_, i) => msg(DAN, `m${i}`));
    r.chats[0] = chat(DAN, "Dan Amir", 350);
    const c = await collect(r, settings.summary, me, new Set());
    const dan = c.chats.find((x) => x.chat === "Dan Amir")!;
    expect(dan.count).toBe(300);
    expect(dan.skipped).toBe(50);
    expect(dan.messages[0].text).toBe("m50");
  });
  it("photos and voice messages are named", async () => {
    r.msgs[DAN] = [msg(DAN, "poster", { kind: "photo" }), msg(DAN, "", { kind: "voice message" })];
    const c = await collect(r, settings.summary, me, new Set());
    expect(c.chats[0].messages.map((m) => m.text)).toEqual(["(photo) poster", "(voice message)"]);
  });
});

describe("runSummary", () => {
  const write = vi.fn(async (input: SumInput) => [`*WhatsApp summary · 13:00, Mon 21 Dec*\n${input.chats.map((c) => c.chat).join(", ")}`]);
  const run = (o: Partial<Parameters<typeof runSummary>[0]> = {}) =>
    runSummary({ reader: r, settings: () => settings, save: (p) => (settings = mergeSettings(settings, p)), write, healthy: () => true, pcName: "LAPTOP", ...o });

  it("sends into the summaries group, marks it unread and moves the bookmarks", async () => {
    const out = await run();
    expect(out).toMatchObject({ sent: true, chats: 2 });
    expect(r.sent).toEqual([{ chatId: SUMS, text: "*WhatsApp summary · 13:00, Mon 21 Dec*\nDan Amir, Board" }]);
    expect(r.unread).toEqual([SUMS]);
    expect(out.bookmarks![DAN]).toBe(r.msgs[DAN][3].id);
  });
  it("or into the assistant's group", async () => {
    settings = mergeSettings(settings, { summary: { target: "assistant" } });
    await run();
    expect(r.sent[0].chatId).toBe(ASSIST);
  });
  it("or to himself (Message yourself), marked unread there", async () => {
    settings = mergeSettings(settings, { summary: { target: "me" } });
    await run();
    expect(r.sent.map((x) => x.chatId)).toEqual([ME]);
    expect(r.unread).toEqual([ME]);
    expect(r.descriptions).toEqual([]);
  });
  it("finds the group by name, with only him in it, and sets its description once", async () => {
    settings = mergeSettings(settings, { summary: { groupId: "" } });
    await run();
    expect(settings.summary.groupId).toBe(SUMS);
    expect(r.descriptions).toEqual([{ chatId: SUMS, text: "Your WhatsApp summaries. They only come while LAPTOP is on and WhatsApp Edith is running." }]);
    await run();
    expect(r.descriptions.length).toBe(1);
  });
  it("no summaries group: nothing sent, says so", async () => {
    r.chats = r.chats.filter((c) => c.id !== SUMS);
    settings = mergeSettings(settings, { summary: { groupId: "" } });
    expect(await run()).toEqual({ sent: false, chats: 0, error: "No summaries group" });
    expect(r.sent).toEqual([]);
  });
  it("someone else in the summaries group: nothing sent", async () => {
    r.members[SUMS] = [ME, DAN];
    const out = await run();
    expect(out.sent).toBe(false);
    expect(out.error).toMatch(/someone else/i);
    expect(r.sent).toEqual([]);
  });
  it("nothing unread: nothing sent", async () => {
    r.chats = r.chats.map((c) => ({ ...c, unread: 0 }));
    expect(await run()).toEqual({ sent: false, chats: 0 });
    expect(r.sent).toEqual([]);
  });
  it("another PC just sent one: nothing", async () => {
    r.msgs[SUMS] = [msg(SUMS, "*WhatsApp summary · 13:00, Mon 21 Dec*\n…", { fromMe: true, t: Date.now() - 30_000 })];
    expect(await run()).toMatchObject({ sent: false, error: "Sent from another PC" });
  });
  it("its own summary, just sent, isn't another PC's", async () => {
    await run();
    r.chats = r.chats.map((c) => (c.id === DAN ? { ...c, unread: 1 } : { ...c, unread: 0 }));
    r.msgs[DAN].push(msg(DAN, "one more"));
    const out = await run();
    expect(out).toMatchObject({ sent: true, chats: 1 });
  });
  it("background reading broken: says so", async () => {
    expect(await run({ healthy: () => false })).toEqual({ sent: false, chats: 0, error: "Background reading needs an update" });
  });
  it("creates the group", async () => {
    const { createSummaryGroup } = await import("../src/main/summary-run");
    r.chats = r.chats.filter((c) => c.id !== SUMS);
    settings = mergeSettings(settings, { summary: { groupId: "", groupName: "My sums" } });
    const id = await createSummaryGroup({ reader: r, settings: () => settings, save: (p) => (settings = mergeSettings(settings, p)), pcName: "LAPTOP" });
    expect(r.created).toEqual(["My sums"]);
    expect(settings.summary.groupId).toBe(id);
  });
});
