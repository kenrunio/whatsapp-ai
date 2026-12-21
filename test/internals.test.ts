// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { internalsScript } from "../src/preload/internals";
import { BgChat, BgEvent, BgMsg, DEFAULT_MAP, ReadingMap, kindOf } from "../src/shared/bg";

const FAKE = readFileSync(path.join(__dirname, "..", "e2e", "fixture", "fake-wa.js"), "utf8");
const run = (code: string) => new Function(code)();

let api: { call: (op: string, ...args: unknown[]) => Promise<any> };
let fake: any;
let events: BgEvent[];
let listener: ((e: MessageEvent) => void) | null = null;
const PERSON = "972501234567@c.us";
const GROUP = "120363001@g.us";

beforeEach(() => {
  run(FAKE);
  fake = (window as any).__fakeWa;
  fake.makeChat(PERSON, { name: "Dan Amir", unread: 2 });
  fake.makeChat(GROUP, { name: "Board 2027", participants: [fake.ME, "972500000009@c.us"] });
  fake.makeChat("120363002@g.us", { name: "Old group", archived: true });
  fake.addMsg(PERSON, { body: "the tickets are for 20:15", t: 1_700_000_000 });
  fake.addMsg(PERSON, { body: "", type: "image", caption: "poster", t: 1_700_000_100 });
  fake.addMsg(GROUP, { body: "hi @Alex", mentions: [fake.ME], t: 1_700_000_200, senderName: "Ehud" });
  (window as any).__waai_n?.stop();
  delete (window as any).__waai_n;
  run(internalsScript("n", DEFAULT_MAP));
  api = (window as any).__waai_n;
  events = [];
  if (listener) window.removeEventListener("message", listener);
  listener = (e) => {
    if ((e.data as any)?.__waaiEvt === "n") events.push((e.data as any).event);
  };
  window.addEventListener("message", listener);
});

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("reading WhatsApp's own data", () => {
  it("lists the chats", async () => {
    const chats: BgChat[] = await api.call("chats");
    const dan = chats.find((c) => c.id === PERSON)!;
    expect(dan).toMatchObject({ name: "Dan Amir", isGroup: false, unread: 2, archived: false, phone: "972501234567" });
    expect(chats.find((c) => c.id === GROUP)).toMatchObject({ isGroup: true, phone: "" });
    expect(chats.find((c) => c.id === "120363002@g.us")!.archived).toBe(true);
  });
  it("reads a chat's newest messages, as text and kinds", async () => {
    const msgs: BgMsg[] = await api.call("messages", PERSON, { max: 10 });
    expect(msgs.map((m) => [m.kind, m.text])).toEqual([
      ["text", "the tickets are for 20:15"],
      ["photo", "poster"],
    ]);
    expect(msgs[0].t).toBe(1_700_000_000_000);
    expect(msgs[0].chatId).toBe(PERSON);
    const one: BgMsg[] = await api.call("messages", PERSON, { max: 1 });
    expect(one.map((m) => m.text)).toEqual(["poster"]);
  });
  it("knows a mention of him and who wrote in a group", async () => {
    const [m]: BgMsg[] = await api.call("messages", GROUP, { max: 5 });
    expect(m.mentions).toContain(fake.ME);
    expect(m.senderName).toBe("Ehud");
    expect(m.sender).toBe("972500000009@c.us");
  });
  it("loads earlier messages, without opening the chat, back to a time", async () => {
    fake.earlier(PERSON, [{ body: "old one", t: 1_600_000_000 }, { body: "older two", t: 1_650_000_000 }]);
    const msgs: BgMsg[] = await api.call("messages", PERSON, { sinceMs: 1_640_000_000_000, loadEarlier: true, max: 100 });
    expect(msgs.map((m) => m.text)).toEqual(["older two", "the tickets are for 20:15", "poster"]);
  });
  it("lets the older messages go again once read, so WhatsApp's memory doesn't fill up", async () => {
    fake.earlier(PERSON, [{ body: "old one", t: 1_600_000_000 }, { body: "older two", t: 1_650_000_000 }]);
    const msgs: BgMsg[] = await api.call("messages", PERSON, { sinceMs: 0, loadEarlier: true, max: 100 });
    expect(msgs.map((m) => m.text)).toEqual(["old one", "older two", "the tickets are for 20:15", "poster"]);
    const chat = fake.Chat.get(PERSON);
    expect(chat.msgs.getModelsArray().map((m: any) => m.body || m.caption)).toEqual(["the tickets are for 20:15", "poster"]);
    expect(fake.Msg.getModelsArray().some((m: any) => m.body === "old one")).toBe(false);
    expect(chat.msgs.msgLoadState.noEarlierMsgs).toBe(false);
  });
  it("lets go again of older messages WhatsApp loads back on its own a few seconds later", async () => {
    fake.earlier(PERSON, [{ body: "old one", t: 1_600_000_000 }]);
    vi.useFakeTimers();
    try {
      await api.call("messages", PERSON, { sinceMs: 0, loadEarlier: true, max: 100 });
      const chat = fake.Chat.get(PERSON);
      fake.earlier(PERSON, [{ body: "back again", t: 1_600_000_000 }]);
      chat.msgs.list.unshift(...chat.earlier.splice(0));
      expect(chat.msgs.getModelsArray().length).toBe(3);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(chat.msgs.getModelsArray().length).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
  it("keeps them when he has that chat open", async () => {
    fake.earlier(PERSON, [{ body: "old one", t: 1_600_000_000 }]);
    fake.Chat.get(PERSON).active = true;
    await api.call("messages", PERSON, { sinceMs: 0, loadEarlier: true, max: 100 });
    expect(fake.Chat.get(PERSON).msgs.getModelsArray().length).toBe(3);
  });
  it("says so when the older messages can't be loaded, rather than taking what it has", async () => {
    fake.earlier(PERSON, [{ body: "old one", t: 1_600_000_000 }]);
    fake.state.loadBroken = true;
    await expect(api.call("messages", PERSON, { sinceMs: 0, loadEarlier: true, max: 100 })).rejects.toThrow(/older messages/);
  });
  it("his own messages say whether they were sent, delivered or read", async () => {
    fake.addMsg(PERSON, { body: "see you at 8", fromMe: true, ack: 3 });
    fake.addMsg(PERSON, { body: "and bring the tickets", fromMe: true, ack: 2 });
    const msgs: BgMsg[] = await api.call("messages", PERSON, { max: 10 });
    expect(msgs.filter((m) => m.fromMe).map((m) => [m.text, m.ack])).toEqual([["see you at 8", 3], ["and bring the tickets", 2]]);
    expect(msgs.find((m) => !m.fromMe)!.ack).toBeUndefined();
  });
  it("participants of a group, and who he is", async () => {
    expect(await api.call("participants", GROUP)).toEqual([fake.ME, "972500000009@c.us"]);
    expect(await api.call("me")).toEqual({ pn: fake.ME, lid: fake.ME_LID });
  });
});

describe("events", () => {
  it("a new message, an edit and a deletion for everyone", async () => {
    const m = fake.incoming(PERSON, "new here");
    await flush();
    expect(events[0]).toMatchObject({ kind: "msg", msg: { text: "new here", chatId: PERSON, fromMe: false } });
    fake.edit(m, "edited text");
    await flush();
    expect(events[1]).toMatchObject({ kind: "edit", msg: { text: "edited text", edited: true } });
    fake.revoke(m);
    await flush();
    expect(events[2]).toEqual({ kind: "revoke", chatId: PERSON, id: String(m.id) });
    await expect(api.call("revoke", PERSON, String(m.id))).rejects.toThrow(/his own/);
  });
  it("a new message in a disappearing-message chat says so", async () => {
    fake.makeChat("972500000055@c.us", { name: "Secret", ephemeral: true });
    fake.incoming("972500000055@c.us", "gone soon");
    fake.incoming(PERSON, "stays");
    await flush();
    expect(events[0]).toMatchObject({ kind: "msg", ephemeral: true });
    expect(events[1].kind === "msg" && !!(events[1] as { ephemeral?: boolean }).ephemeral).toBe(false);
  });
  it("messages loaded from history are not new messages", async () => {
    fake.addMsg(PERSON, { body: "loaded", isNewMsg: false });
    await flush();
    expect(events).toEqual([]);
  });
});

describe("actions", () => {
  it("send, react, typing, mark unread, description, create a group", async () => {
    const id = await api.call("sendText", GROUP, "*Edith:* hello");
    expect(fake.state.sent).toEqual([{ chatId: GROUP, text: "*Edith:* hello" }]);
    expect(typeof id).toBe("string");
    await api.call("react", GROUP, id, "👀");
    expect(fake.state.reactions).toEqual([{ id, emoji: "👀" }]);
    await api.call("typing", GROUP, true);
    await api.call("typing", GROUP, false);
    expect(fake.state.typing).toEqual([{ chatId: GROUP, on: true }, { chatId: GROUP, on: false }]);
    await api.call("markUnread", GROUP);
    expect(fake.state.unread).toEqual([GROUP]);
    await api.call("setDescription", GROUP, "Ask me anything");
    expect(fake.state.descriptions).toEqual([{ chatId: GROUP, text: "Ask me anything" }]);
    const g = await api.call("createGroup", "Summaries");
    expect(g).toMatch(/@g\.us$/);
    expect(fake.state.created[0].name).toBe("Summaries");
    // the code wasn't loaded: the New group flow's bundle was, first (once)
    expect(fake.state.bundles).toBe(1);
    await api.call("createGroup", "Second");
    expect(fake.state.bundles).toBe(1);
  });
  it("opens a chat (the AI search button opens the assistant's group)", async () => {
    expect(await api.call("openChat", GROUP)).toBe(true);
    expect(fake.state.opened).toEqual([GROUP]);
  });
  it("opening a chat that isn't there says so", async () => {
    await expect(api.call("openChat", "123@g.us")).rejects.toThrow();
  });
  it("edits his own message's text (the assistant's thinking line into its answer)", async () => {
    const id = await api.call("sendText", GROUP, "*Edith:* 💭 Thinking…");
    expect(await api.call("editText", GROUP, id, "*Edith:* the answer")).toBe(true);
    expect(fake.state.edited).toEqual([{ id, text: "*Edith:* the answer" }]);
    await expect(api.call("editText", GROUP, id, "with {braces}")).rejects.toThrow(/\{/);
    const theirs = fake.addMsg(GROUP, { body: "not mine" });
    await expect(api.call("editText", GROUP, String(theirs.id), "x")).rejects.toThrow(/his own/);
    fake.state.editBroken = true;
    await expect(api.call("editText", GROUP, id, "again")).rejects.toThrow();
  });
  it("text with { or } is never sent", async () => {
    await expect(api.call("sendText", GROUP, "hi {x}")).rejects.toThrow(/\{/);
    expect(fake.state.sent).toEqual([]);
  });
});

describe("health and the reading map", () => {
  it("healthy as it is", async () => {
    expect(await api.call("health")).toMatchObject({ ok: true, problems: [] });
  });
  it("a renamed field shows, and a new map mends it", async () => {
    fake.renameField("body", "text2");
    const h = await api.call("health");
    expect(h.ok).toBe(false);
    expect(h.problems).toContain("msg.body");
    const map: ReadingMap = { ...DEFAULT_MAP, msg: { ...DEFAULT_MAP.msg, body: ["text2"] } };
    expect((await api.call("validate", map, { msgs: [{ id: "", chatId: PERSON, text: "the tickets are for 20:15" }] })).ok).toBe(true);
    await api.call("setMap", map);
    expect((await api.call("health")).ok).toBe(true);
    const msgs: BgMsg[] = await api.call("messages", PERSON, { max: 10 });
    expect(msgs[0].text).toBe("the tickets are for 20:15");
  });
  it("validate names what doesn't match", async () => {
    const r = await api.call("validate", DEFAULT_MAP, { msgs: [{ id: "", chatId: PERSON, text: "something else" }] });
    expect(r.ok).toBe(false);
    expect(r.mismatches.length).toBeGreaterThan(0);
  });
  it("discover finds the marker and describes its message and chat", async () => {
    fake.addMsg(GROUP, { body: "🔧 marker ABCDE", fromMe: true });
    fake.renameField("body", "text2");
    const d = await api.call("discover", "🔧 marker ABCDE");
    expect(d.found).toBe(true);
    expect(d.msg.text2).toMatchObject({ type: "string", sample: "🔧 marker ABCDE" });
    expect(d.chat.formattedTitle).toMatchObject({ type: "string", sample: "Board 2027" });
    expect(d.where.msgs).toEqual(["WAWebCollections", "Msg"]);
    expect(d.where.chats).toEqual(["WAWebCollections", "Chat"]);
  });
});

describe("kinds", () => {
  it("maps WhatsApp's types to words", () => {
    expect(kindOf("chat")).toBe("text");
    expect(kindOf("ptt")).toBe("voice message");
    expect(kindOf("vcard")).toBe("contact");
    expect(kindOf("poll_creation")).toBe("poll");
    expect(kindOf("weird")).toBe("other");
  });
});

describe("review fixes: actions don't follow the reading map", () => {
  it("typing, the description and sending reach the right chat even with a wrong map", async () => {
    const wrong: ReadingMap = { ...DEFAULT_MAP, where: { ...DEFAULT_MAP.where, chats: ["WAWebCollections", "Contact"] }, chat: { ...DEFAULT_MAP.chat, id: ["formattedTitle"] } };
    await api.call("setMap", wrong);
    await api.call("typing", GROUP, true);
    expect(fake.state.typing.at(-1)).toEqual({ chatId: GROUP, on: true });
    await api.call("setDescription", GROUP, "about");
    expect(fake.state.descriptions.at(-1)).toEqual({ chatId: GROUP, text: "about" });
    // an older WhatsApp took four separate values: still called that way there
    const job = (globalThis as any).window.require("WAWebGroupModifyInfoJob");
    const now = job.setGroupDescription;
    job.setGroupDescription = async (w: any, text: string, newId: string, _prev: unknown) => fake.state.descriptions.push({ chatId: w._serialized, text, old: !!newId });
    await api.call("setDescription", GROUP, "older");
    job.setGroupDescription = now;
    expect(fake.state.descriptions.at(-1)).toEqual({ chatId: GROUP, text: "older", old: true });
    await api.call("sendText", PERSON, "hello").catch(() => undefined);
    expect(fake.state.sent.at(-1)).toEqual({ chatId: PERSON, text: "hello" });
  });
});

describe("review fixes: checking a new map", () => {
  it("a known message the map can't find by its id is a mismatch", async () => {
    const [m] = await api.call("messages", PERSON, { max: 1 });
    const badId: ReadingMap = { ...DEFAULT_MAP, msg: { ...DEFAULT_MAP.msg, id: ["t"] } };
    const v = await api.call("validate", badId, { msgs: [{ id: m.id, chatId: PERSON, text: m.text, fromMe: false }], chats: [{ id: PERSON, name: "Dan Amir" }] });
    expect(v.ok).toBe(false);
  });
  it("his or not is checked too", async () => {
    const [m] = await api.call("messages", PERSON, { max: 1 });
    const alwaysMine: ReadingMap = { ...DEFAULT_MAP, msg: { ...DEFAULT_MAP.msg, fromMe: ["id"] } };
    const v = await api.call("validate", alwaysMine, { msgs: [{ id: m.id, chatId: PERSON, text: m.text, fromMe: false }] });
    expect(v.ok).toBe(false);
    expect((await api.call("validate", DEFAULT_MAP, { msgs: [{ id: m.id, chatId: PERSON, text: m.text, fromMe: false }] })).ok).toBe(true);
  });
});

describe("which chat is open", () => {
  it("the open chat's id, or nothing", async () => {
    expect(await api.call("activeChat")).toBe("");
    await api.call("openChat", GROUP);
    expect(await api.call("activeChat")).toBe(GROUP);
  });
});

describe("older messages from the phone", () => {
  const OPTS = { waitMs: 600, stepMs: 20 };
  const older = (n: number, from: number) => Array.from({ length: n }, (_, i) => ({ body: `old ${i}`, t: from + i }));
  it("what the phone sent too late for the last call is given by the next one (everything older than what is kept)", async () => {
    fake.onPhone(PERSON, older(120, 1_600_000_000));
    const kept = Math.min(...(await api.call("messages", PERSON, { max: 9999 })).map((m: BgMsg) => m.t));
    fake.state.phoneDelay = 200;
    const r1 = await api.call("olderFromPhone", PERSON, { waitMs: 40, stepMs: 20, below: kept });
    expect(r1).toMatchObject({ answered: false, msgs: [] });
    await new Promise((res) => setTimeout(res, 300));
    fake.state.phoneDelay = 30;
    const r2 = await api.call("olderFromPhone", PERSON, { ...OPTS, below: kept });
    // the late 50 (old 70 … 119) and the 50 this call fetched
    expect(r2.msgs.map((m: BgMsg) => m.text)).toContain("old 119");
    expect(r2.msgs).toHaveLength(100);
  });
  it("asks the phone, waits for what it sends, and gives only those; then says the phone has nothing older", async () => {
    fake.onPhone(PERSON, older(120, 1_600_000_000));
    const r1 = await api.call("olderFromPhone", PERSON, OPTS);
    expect(r1).toMatchObject({ answered: true, more: true });
    // the newest 50 of the phone's older ones (old 70 … old 119)
    expect(r1.msgs.map((m: BgMsg) => m.text)).toEqual(Array.from({ length: 50 }, (_, i) => `old ${70 + i}`));
    const r2 = await api.call("olderFromPhone", PERSON, OPTS);
    expect(r2.msgs).toHaveLength(50);
    const r3 = await api.call("olderFromPhone", PERSON, OPTS);
    expect(r3).toMatchObject({ answered: true, more: false });
    expect(r3.msgs).toHaveLength(20);
    // nothing more: no request
    const asked = fake.state.phoneRequests;
    expect((await api.call("olderFromPhone", PERSON, OPTS)).msgs).toEqual([]);
    expect(fake.state.phoneRequests).toBe(asked);
  });
  it("keeps only a few of them in WhatsApp's memory meanwhile, and lets them all go at the end", async () => {
    const start = fake.Chat.get(PERSON).msgs.list.length;
    fake.onPhone(PERSON, older(400, 1_600_000_000));
    for (let i = 0; i < 4; i++) await api.call("olderFromPhone", PERSON, OPTS);
    expect(fake.Chat.get(PERSON).msgs.list.length).toBeLessThanOrEqual(start + 100);
    await api.call("letGo", PERSON);
    expect(fake.Chat.get(PERSON).msgs.list.length).toBe(start);
  });
  it("asks only when WhatsApp's own link would: 0 (more on the phone); not 4 (the rest only on the phone), 1, 2, 3, 5, 6 or missing", async () => {
    for (const [type, asks] of [[0, true], [4, false], [1, false], [2, false], [3, false], [5, false], [6, false], [undefined, false]] as const) {
      fake.state.phoneOffline = true;
      fake.onPhone(PERSON, older(10, 1_500_000_000 + Number(type ?? 9) * 1000));
      fake.Chat.get(PERSON).endOfHistoryTransferType = type;
      const asked = fake.state.phoneRequests ?? 0;
      const r = await api.call("olderFromPhone", PERSON, OPTS);
      expect([type, r.more, (fake.state.phoneRequests ?? 0) - asked]).toEqual([type, asks, asks ? 1 : 0]);
      await api.call("letGo", PERSON);
      fake.Chat.get(PERSON).onPhone.length = 0;
    }
    fake.state.phoneOffline = false;
  });
  it("the phone has sent what it can (4, the rest only on the phone): nothing more to ask", async () => {
    fake.state.phoneRestOnPhone = true;
    fake.onPhone(PERSON, older(30, 1_600_000_000));
    const r = await api.call("olderFromPhone", PERSON, OPTS);
    expect(r).toMatchObject({ answered: true, more: false });
    expect(fake.Chat.get(PERSON).endOfHistoryTransferType).toBe(4);
    fake.state.phoneRestOnPhone = false;
  });
  it("WhatsApp's brake is on (too many unanswered): asks nothing, says until when", async () => {
    fake.onPhone(PERSON, older(60, 1_600_000_000));
    const rec = fake.onDemand.historySyncOnDemandRequestsFailureRecord;
    rec.disableRequestSending = true;
    rec.firstFailureRequestTimeStampSec = 1_800_000_000;
    const asked = fake.state.phoneRequests ?? 0;
    const r = await api.call("olderFromPhone", PERSON, OPTS);
    expect(r).toMatchObject({ paused: true, until: (1_800_000_000 + 7200) * 1000, answered: false, msgs: [] });
    expect(fake.state.phoneRequests ?? 0).toBe(asked);
    rec.disableRequestSending = false;
  });
  it("Continue during WhatsApp's brake: its count of unanswered requests starts again, and asking works", async () => {
    fake.onPhone(PERSON, older(60, 1_600_000_000));
    const rec = fake.onDemand.historySyncOnDemandRequestsFailureRecord;
    Object.assign(rec, { disableRequestSending: true, failureCount: 10, firstFailureRequestTimeStampSec: 1_800_000_000 });
    expect(await api.call("phoneUnpause")).toBe(true);
    expect(rec).toMatchObject({ disableRequestSending: false, failureCount: 0, firstFailureRequestTimeStampSec: 0 });
    const r = await api.call("olderFromPhone", PERSON, OPTS);
    expect(r.paused).toBeFalsy();
    expect(r.answered).toBe(true);
    // not on: nothing to lift
    expect(await api.call("phoneUnpause")).toBe(false);
  });
  it("the phone doesn't answer (off, no signal): says so, after waiting", async () => {
    fake.onPhone(PERSON, older(60, 1_600_000_000));
    fake.state.phoneOffline = true;
    const r = await api.call("olderFromPhone", PERSON, OPTS);
    expect(r).toMatchObject({ answered: false, more: true, msgs: [] });
  });
  it("WhatsApp has the feature off for this account: says so, asks nothing", async () => {
    fake.onPhone(PERSON, older(60, 1_600_000_000));
    fake.state.phoneOff = true;
    expect(await api.call("olderFromPhone", PERSON, OPTS)).toMatchObject({ off: true, more: false, msgs: [] });
    expect(fake.state.phoneRequests ?? 0).toBe(0);
  });
});
