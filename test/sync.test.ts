// Runs under Electron's Node (npm test): the SQLCipher add-on needs it.
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Archive } from "../src/main/archive/db";
import { ArchiveSync, phoneLayers } from "../src/main/archive/sync";
import { BgChat, BgEvent, BgMsg } from "../src/shared/bg";

const DAN = "972501234567@c.us";
const BOARD = "120363001@g.us";
const NEWS = "1203630099@newsletter";

const chat = (id: string, name: string, t: number, o: Partial<BgChat> = {}): BgChat => ({ id, name, isGroup: id.endsWith("@g.us"), unread: 0, archived: false, muted: false, pinned: false, ephemeral: false, t, phone: "", ...o });
const msg = (chatId: string, id: string, t: number, text = id): BgMsg => ({ id, chatId, fromMe: false, sender: chatId, senderName: "X", t, kind: "text", text, quotedId: "", forwarded: false, mentions: [], edited: false, viewOnce: false });

class FakeReader {
  healthy = true;
  chats: BgChat[] = [];
  msgs: Record<string, BgMsg[]> = {};
  failing = new Set<string>();
  /** older messages only the phone has, newest last; handed out 2 at a time */
  phone: Record<string, BgMsg[]> = {};
  /** requests the phone doesn't answer, counted down */
  silent = 0;
  off = false;
  /** WhatsApp's brake on asking the phone: on for this many requests */
  paused = 0;
  /** chats whose request fails */
  throwing = new Set<string>();
  onLetGo: (id: string) => void = () => {};
  calls: { op: string; args: unknown[] }[] = [];
  private fns: ((e: BgEvent) => void)[] = [];
  on(fn: (e: BgEvent) => void) {
    this.fns.push(fn);
  }
  emit(e: BgEvent) {
    for (const f of this.fns) f(e);
  }
  async call<T>(op: string, ...args: unknown[]): Promise<T> {
    this.calls.push({ op, args });
    if (op === "chats") return this.chats as T;
    if (op === "messages") {
      const [id, o] = args as [string, { sinceMs?: number; max?: number }];
      if (this.failing.has(id)) throw new Error("boom");
      return (this.msgs[id] ?? []).filter((m) => m.t > (o.sinceMs ?? 0)).slice(-(o.max ?? 300)) as T;
    }
    if (op === "olderFromPhone") {
      const [id, o] = args as [string, { dry?: boolean }];
      if (o?.dry) return { off: false, dry: true, kind: 0, more: (this.phone[id] ?? []).length > 0, answered: false, msgs: [] } as T;
      if (this.off) return { off: true, more: false, answered: false, msgs: [] } as T;
      if (this.throwing.has(id)) throw new Error("rate-limited");
      if (this.paused > 0) {
        this.paused--;
        return { off: false, paused: true, until: Date.now() + 3_600_000, more: true, answered: false, msgs: [] } as T;
      }
      const left = this.phone[id] ?? [];
      if (!left.length) return { off: false, more: false, answered: false, msgs: [] } as T;
      if (this.silent > 0) {
        this.silent--;
        return { off: false, more: true, answered: false, msgs: [] } as T;
      }
      const msgs = left.splice(-2);
      return { off: false, more: left.length > 0, answered: true, msgs } as T;
    }
    if (op === "phoneUnpause") {
      this.paused = 0;
      return true as T;
    }
    if (op === "letGo") {
      this.onLetGo(args[0] as string);
      return true as T;
    }
    throw new Error(op);
  }
}

let dir: string;
let a: Archive;
let r: FakeReader;
let s: ArchiveSync;
const noSleep = async () => {};

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "waai-sync-"));
  a = Archive.open(path.join(dir, "a.db"), Buffer.alloc(32, 1));
  r = new FakeReader();
  r.chats = [chat(DAN, "Dan Amir", 3000), chat(BOARD, "Board", 2000), chat(NEWS, "Some channel", 9000), chat("status@broadcast", "Status", 9000)];
  r.msgs = { [DAN]: [msg(DAN, "d1", 1000), msg(DAN, "d2", 3000)], [BOARD]: [msg(BOARD, "b1", 2000)], [NEWS]: [msg(NEWS, "n1", 9000)] };
  s = new ArchiveSync(r, () => a, { busy: () => false, sleep: noSleep });
});
afterEach(() => {
  s.stop();
  a.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("filling the archive", () => {
  it("a live message lands once; edits and deletions follow", async () => {
    s.start();
    const m = msg(DAN, "live1", 5000, "hello there");
    r.emit({ kind: "msg", msg: m });
    r.emit({ kind: "msg", msg: m });
    expect(a.stats().messages).toBe(1);
    r.emit({ kind: "edit", msg: { ...m, text: "hello again", edited: true } });
    expect(a.search({ words: ["again"] }).length).toBe(1);
    r.emit({ kind: "revoke", chatId: DAN, id: "live1" });
    expect(a.search({ words: ["again"] })).toEqual([]);
  });
  it("no archive (turned off): live messages are ignored", () => {
    const off = new ArchiveSync(r, () => null, { busy: () => false, sleep: noSleep });
    off.start();
    r.emit({ kind: "msg", msg: msg(DAN, "x", 1) });
    off.stop();
    expect(a.stats().messages).toBe(0);
  });
  it("catch-up adds only what is missing, and skips channels and status", async () => {
    a.upsertChat(chat(DAN, "Dan Amir", 0));
    a.addMessage(msg(DAN, "d1", 1000));
    await s.catchUp();
    expect(a.stats().messages).toBe(3);
    const asked = r.calls.filter((c) => c.op === "messages");
    expect(asked.map((c) => c.args[0])).toEqual([DAN, BOARD]);
    expect(asked[0].args[1]).toMatchObject({ sinceMs: 1000, loadEarlier: true });
    // nothing new: nothing asked
    r.calls = [];
    await s.catchUp();
    expect(r.calls.filter((c) => c.op === "messages")).toEqual([]);
  });
  it("says when the whole history has been read", async () => {
    expect(s.progress().finishedAt).toBe(0);
    await s.history();
    expect(s.progress().finishedAt).toBeGreaterThan(0);
  });
  it("history runs once, and names chats that keep failing (retried until they load)", async () => {
    r.failing.add(BOARD);
    await s.history();
    expect(a.stats().messages).toBe(2);
    expect(s.progress()).toMatchObject({ done: 2, total: 2, failed: ["Board"] });
    expect(r.calls.filter((c) => c.op === "messages" && c.args[0] === BOARD).length).toBe(3);
    // the next run (the next start) retries only the failed chat
    r.calls = [];
    await s.history();
    expect([...new Set(r.calls.filter((c) => c.op === "messages").map((c) => c.args[0]))]).toEqual([BOARD]);
    r.failing.clear();
    await s.history();
    r.calls = [];
    await s.history();
    expect(r.calls.filter((c) => c.op === "messages")).toEqual([]);
  });
  it("a failed chat is retried at the next start, and the failure is remembered", async () => {
    r.failing.add(BOARD);
    await s.history();
    const s2 = new ArchiveSync(r, () => a, { busy: () => false, sleep: noSleep });
    expect(s2.progress().failed).toEqual(["Board"]);
    r.failing.clear();
    r.calls = [];
    await s2.history();
    expect(r.calls.filter((c) => c.op === "messages").map((c) => c.args[0])).toEqual([BOARD]);
    expect(s2.progress().failed).toEqual([]);
    expect(a.stats().messages).toBe(3);
  });
  it("reading broken: live messages are not stored (empty text would stick)", () => {
    s.start();
    r.healthy = false;
    r.emit({ kind: "msg", msg: msg(DAN, "x1", 9000, "") });
    expect(a.stats().messages).toBe(0);
  });
  it("a message stored with empty text gets its text when read again", () => {
    a.addMessage(msg(DAN, "e1", 100, ""));
    a.addMessage(msg(DAN, "e1", 100, "the real text"));
    expect(a.search({ words: ["real"] }).length).toBe(1);
  });
  it("disappearing-message chats: nothing stored, live or caught up", async () => {
    r.chats.push(chat("972500000077@c.us", "Secret", 9000, { ephemeral: true }));
    r.msgs["972500000077@c.us"] = [msg("972500000077@c.us", "s1", 8000)];
    await s.catchUp();
    s.start();
    r.emit({ kind: "msg", msg: msg("972500000077@c.us", "s2", 9500) });
    expect(a.search({ words: ["s1"] }).length + a.search({ words: ["s2"] }).length).toBe(0);
    expect(a.stats().messages).toBe(3);
  });
  it("a disappearing-message chat this PC hasn't listed yet (a new contact, or the timer just turned on): its live message isn't stored", () => {
    s.start();
    r.emit({ kind: "msg", msg: msg("972500000088@c.us", "gone1", 9600, "vanishing words"), ephemeral: true });
    r.emit({ kind: "msg", msg: msg(DAN, "gone2", 9700, "timer just on"), ephemeral: true });
    expect(a.search({ words: ["vanishing"] }).length + a.search({ words: ["timer"] }).length).toBe(0);
  });
  it("history asked for twice at once (WhatsApp Web reloaded meanwhile) reads each chat once", async () => {
    await Promise.all([s.history(), s.history()]);
    const reads = r.calls.filter((c) => c.op === "messages" && (c.args[1] as { loadEarlier?: boolean }).loadEarlier).map((c) => c.args[0]);
    expect(reads.sort()).toEqual([BOARD, DAN].sort());
  });
  it("history waits while WhatsApp Edith is busy", async () => {
    let busy = true;
    let waited = 0;
    const s2 = new ArchiveSync(r, () => a, {
      busy: () => busy,
      sleep: async () => {
        waited++;
        if (waited > 3) busy = false;
      },
    });
    await s2.history();
    expect(waited).toBeGreaterThan(3);
    expect(a.stats().messages).toBe(3);
  });
  it("reads the history again once if 1.3.5 or earlier marked it read (older messages didn't load then)", async () => {
    a.setKv("history.done", "1766000000000");
    a.setKv("history.retry", "[]");
    expect(s.progress().finishedAt).toBe(0);
    await s.history();
    expect(r.calls.filter((c) => c.op === "messages").length).toBe(2);
    expect(s.progress().finishedAt).toBeGreaterThan(0);
    r.calls = [];
    await s.history();
    expect(r.calls.filter((c) => c.op === "messages")).toEqual([]);
  });
  it("chats that WhatsApp's list shows only later (it fills in at startup) are read too, before it's done", async () => {
    const all = r.chats;
    let asks = 0;
    const real = r.call.bind(r);
    r.call = async <T,>(op: string, ...args: unknown[]): Promise<T> => {
      if (op === "chats") {
        asks++;
        // the first look sees only Dan; Board comes into the list a little later
        return (asks <= 2 ? all.filter((c) => c.id === DAN) : all) as T;
      }
      return real<T>(op, ...args);
    };
    await s.history();
    expect([...new Set(r.calls.filter((c) => c.op === "messages").map((c) => c.args[0]))].sort()).toEqual([BOARD, DAN].sort());
    expect(a.stats().messages).toBe(3);
    expect(s.progress().finishedAt).toBeGreaterThan(0);
  });
  it("reads the history again once if 1.3.7 or earlier marked it read (it could stop after the first chats)", async () => {
    a.setKv("history.v2.done", "1797844331706");
    a.setKv("history.v2.retry", "[]");
    expect(s.progress().finishedAt).toBe(0);
    await s.history();
    expect(r.calls.filter((c) => c.op === "messages").length).toBe(2);
  });
  it("stop halts a history run", async () => {
    let n = 0;
    const s2 = new ArchiveSync(r, () => a, {
      busy: () => false,
      sleep: async () => {
        if (++n === 1) s2.stop();
      },
    });
    await s2.history();
    expect(s2.progress().finishedAt).toBe(0);
  });
});

describe("older messages from the phone, in layers of three months", () => {
  const slept: number[] = [];
  const Y = new Date().getFullYear();
  /** the middle of a month, `back` years ago */
  const at = (back: number, month: number) => new Date(Y - back, month, 15, 12).getTime();
  const m = (chatId: string, id: string, t: number) => msg(chatId, id, t, id);
  let snaps: any[];
  beforeEach(() => {
    slept.length = 0;
    snaps = [];
    s = new ArchiveSync(r, () => a, { busy: () => false, sleep: async (ms) => void slept.push(ms) });
    // what WhatsApp Web holds: recent; Board is the busiest
    r.msgs = {
      [DAN]: [m(DAN, "d1", Date.now() - 86_400_000)],
      [BOARD]: [m(BOARD, "b1", Date.now() - 3 * 86_400_000), m(BOARD, "b2", Date.now() - 2 * 86_400_000)],
    };
    r.chats = [chat(DAN, "Dan Amir", 3000), chat(BOARD, "Board", 2000)];
    // the phone's older ones, oldest first; it hands out the newest 2 a time
    r.phone = {
      [BOARD]: [m(BOARD, "board-2y", at(2, 1)), m(BOARD, "board-1y-a", at(1, 2)), m(BOARD, "board-1y-b", at(1, 4)), m(BOARD, "board-0y-a", at(0, 1)), m(BOARD, "board-0y-b", at(0, 4))],
      [DAN]: [m(DAN, "dan-2y", at(2, 5)), m(DAN, "dan-1y", at(1, 5)), m(DAN, "dan-0y", at(0, 2))],
    };
    r.onLetGo = () => snaps.push(JSON.parse(JSON.stringify(s.progress().phone)));
  });
  const asked = () => r.calls.filter((c) => c.op === "olderFromPhone").map((c) => c.args[0]);
  it("the layers: the start of each quarter going back, then WhatsApp's 3-year limit", () => {
    const start = new Date(2026, 11, 21, 14).getTime();
    // 4 quarters unless told otherwise; at most 12
    expect(phoneLayers(start, 4)).toEqual([new Date(2026, 9, 1), new Date(2026, 6, 1), new Date(2026, 3, 1), new Date(2026, 0, 1)].map((d) => d.getTime()));
    expect(phoneLayers(start, 99)).toHaveLength(12);
    expect(phoneLayers(start, 1)).toHaveLength(2);
    const l = phoneLayers(start, 12);
    expect(l.slice(0, 5)).toEqual([new Date(2026, 9, 1), new Date(2026, 6, 1), new Date(2026, 3, 1), new Date(2026, 0, 1), new Date(2025, 9, 1)].map((d) => d.getTime()));
    expect(l.at(-1)).toBe(new Date(2024, 0, 1).getTime());
    expect(l).toHaveLength(12);
  });
  it("only once the history WhatsApp Web holds is read", async () => {
    await s.phone();
    expect(asked()).toEqual([]);
  });
  it("every chat back one quarter (busiest first), then all back another, and so on; a chat already past it is skipped", async () => {
    await s.history();
    await s.phone();
    // October: Board, Dan (both go well past it); January this year: Board (Dan is past it);
    // April last year: Dan (to the end of what the phone has); January last year: Board (likewise)
    expect(asked()).toEqual([BOARD, DAN, BOARD, DAN, BOARD]);
    for (const id of ["board-2y", "board-1y-a", "dan-2y"]) expect(a.search({ words: [id] }).length).toBe(1);
    // taken while each chat is being worked on (not done yet: "chat 1 of 2")
    expect(snaps[0]).toMatchObject({ layer: 0, done: 0, total: 2, back: new Date(Y, 9, 1).getTime() });
    expect(snaps[1]).toMatchObject({ layer: 0, done: 1, total: 2 });
    expect(snaps[2]).toMatchObject({ layer: 3, done: 0, total: 2, back: new Date(Y, 0, 1).getTime() });
    expect(snaps[0].layers).toBeGreaterThanOrEqual(12);
    expect(s.progress().phone.finishedAt).toBeGreaterThan(0);
    r.calls.length = 0;
    await s.phone();
    expect(asked()).toEqual([]);
  });
  it("a chat whose phone has nothing older drops out of the later layers", async () => {
    r.phone[DAN] = [m(DAN, "dan-0y", at(0, 2))];
    await s.history();
    await s.phone();
    expect(asked().filter((id) => id === DAN)).toHaveLength(1);
    expect(snaps.at(-1)).toMatchObject({ total: 1 });
  });
  it("carries on after a restart, in the layer it was in", async () => {
    await s.history();
    r.onLetGo = (id) => id === BOARD && s.stop();
    await s.phone();
    r.calls.length = 0;
    r.onLetGo = () => {};
    const again = new ArchiveSync(r, () => a, { busy: () => false, sleep: async () => {} });
    await again.phone();
    expect(asked()).toEqual([DAN, BOARD, DAN, BOARD]);
  });
  it("the phone doesn't answer three chats in a row (off, no signal): waits 10 minutes, then asks again", async () => {
    r.chats.push(chat("972500000003@c.us", "Third", 1000));
    r.msgs["972500000003@c.us"] = [m("972500000003@c.us", "t1", Date.now() - 5 * 86_400_000)];
    r.phone["972500000003@c.us"] = [m("972500000003@c.us", "third-0y", at(0, 3))];
    await s.history();
    r.silent = 6; // two unanswered requests per chat, three chats
    await s.phone();
    expect(slept).toContain(600_000);
    expect(a.search({ words: ["board-2y"] }).length).toBe(1);
    expect(s.progress().phone.finishedAt).toBeGreaterThan(0);
  });
  it("the phone stops answering partway: asked again (a later layer, or the next start)", async () => {
    await s.history();
    let n = 0;
    const call = r.call.bind(r);
    r.call = (async (op: string, ...args: unknown[]) => {
      if (op === "olderFromPhone" && args[0] === BOARD && ++n >= 2 && n <= 3) return { off: false, more: true, answered: false, msgs: [] };
      return call(op, ...args);
    }) as typeof r.call;
    await s.phone();
    await s.phone();
    expect(a.search({ words: ["board-2y"] }).length).toBe(1);
    expect(s.progress().phone.finishedAt).toBeGreaterThan(0);
  });
  it("a request that fails doesn't make the chat count as finished: it is asked again", async () => {
    await s.history();
    r.throwing.add(DAN);
    await s.phone();
    expect(s.progress().phone.finishedAt).toBe(0);
    r.throwing.clear();
    r.calls.length = 0;
    await s.phone();
    expect(a.search({ words: ["dan-2y"] }).length).toBe(1);
    expect(s.progress().phone.finishedAt).toBeGreaterThan(0);
  });
  it("ended with chats the phone didn't answer: says how many are left (not still going), until the next pass", async () => {
    await s.history();
    r.throwing.add(DAN);
    await s.phone();
    expect(s.progress().phone).toMatchObject({ left: 1, finishedAt: 0, waiting: null });
    r.throwing.clear();
    await s.phone();
    expect(s.progress().phone.left).toBe(0);
    expect(s.progress().phone.finishedAt).toBeGreaterThan(0);
  });
  it("the phone answers, except for a chat or two it never answers for: done all the same, saying how many were left out", async () => {
    await s.history();
    const call = r.call.bind(r);
    r.call = (async (op: string, ...args: unknown[]) => {
      if (op === "olderFromPhone" && args[0] === DAN) return { off: false, more: true, answered: false, msgs: [] };
      return call(op, ...args);
    }) as typeof r.call;
    await s.phone();
    expect(a.search({ words: ["board-2y"] }).length).toBe(1);
    expect(s.progress().phone.finishedAt).toBeGreaterThan(0);
    expect(s.progress().phone.left).toBe(1);
    // and it stays done: not asked again at the next start
    r.calls.length = 0;
    await new ArchiveSync(r, () => a, { busy: () => false, sleep: async () => {} }).phone();
    expect(asked()).toEqual([]);
  });
  it("the phone answers for no chat at all (off, no signal): not done, asked again at the next start", async () => {
    await s.history();
    r.silent = 1e6;
    await s.phone();
    expect(s.progress().phone).toMatchObject({ finishedAt: 0, left: 2 });
  });
  it("after a restart, a chat that finished earlier in the layer isn't counted among the chats still in it", async () => {
    // Dan's phone has nothing older than this quarter's: he finishes in the first layer
    r.phone[DAN] = [m(DAN, "dan-0y", at(0, 2))];
    r.chats.push(chat("972500000003@c.us", "Third", 1000));
    r.msgs["972500000003@c.us"] = [m("972500000003@c.us", "t1", Date.now() - 5 * 86_400_000)];
    r.phone["972500000003@c.us"] = [m("972500000003@c.us", "third-2y", at(2, 3))];
    await s.history();
    // stopped in the first layer, after Board and Dan
    r.onLetGo = (id) => id === DAN && s.stop();
    await s.phone();
    r.onLetGo = () => snaps.push(JSON.parse(JSON.stringify(again.progress().phone)));
    const again = new ArchiveSync(r, () => a, { busy: () => false, sleep: async () => {} });
    await again.phone();
    // Board and Third are in the layer, Board is done: "chat 2 of 2", not 3 of 2
    expect(snaps[0]).toMatchObject({ layer: 0, done: 1, total: 2 });
  });
  it("WhatsApp's brake is on: waits (asking nothing), says until when, then carries on", async () => {
    await s.history();
    r.paused = 3;
    const seen: any[] = [];
    const sleep = async (ms: number) => void (slept.push(ms), seen.push(s.progress().phone.waiting));
    s = new ArchiveSync(r, () => a, { busy: () => false, sleep });
    await s.phone();
    expect(seen[0]).toMatchObject({ why: "whatsapp" });
    expect(seen[0].until).toBeGreaterThan(Date.now());
    expect(a.search({ words: ["board-2y"] }).length).toBe(1);
    expect(s.progress().phone.waiting).toBeNull();
    expect(s.progress().phone.finishedAt).toBeGreaterThan(0);
  });
  it("the phone doesn't answer one request: the chat waits for the next round (one unanswered request each, not two)", async () => {
    await s.history();
    r.silent = 1;
    await s.phone();
    expect(asked().slice(0, 2)).toEqual([BOARD, DAN]);
  });
  it("WhatsApp's chat list isn't all there yet (far fewer chats than are kept): waits for it, and never finishes on a short list", async () => {
    await s.history();
    const full = r.chats;
    for (let i = 0; i < 8; i++) a.upsertChat(chat(`9725000001${i}@c.us`, `Old ${i}`, 1));
    // one of ten chats listed, for good
    r.chats = [];
    await s.phone();
    expect(asked()).toEqual([]);
    expect(a.getKv("phone.v5.done")).toBeFalsy();
    expect(a.getKv("phone.v5.state")).toBeFalsy();
    // the list fills in while it waits: the pass runs on the whole of it
    let n = 0;
    s = new ArchiveSync(r, () => a, { busy: () => false, sleep: async () => void (++n === 2 && (r.chats = full)) });
    for (let i = 0; i < 8; i++) full.push(chat(`9725000001${i}@c.us`, `Old ${i}`, 1));
    await s.phone();
    expect(asked()).toContain(BOARD);
  });
  it("goes back only as many quarters as he chose; choosing more later carries on from there", async () => {
    let quarters = 2;
    s = new ArchiveSync(r, () => a, { busy: () => false, sleep: async () => {}, quarters: () => quarters });
    await s.history();
    await s.phone();
    expect(a.search({ words: ["board-0y-a"] }).length).toBe(1);
    expect(a.search({ words: ["board-2y"] }).length).toBe(0);
    expect(s.progress().phone).toMatchObject({ layers: 2 });
    expect(s.progress().phone.finishedAt).toBeGreaterThan(0);
    const n = asked().length;
    await s.phone();
    expect(asked().length).toBe(n);
    quarters = 12;
    await s.phone();
    expect(a.search({ words: ["board-2y"] }).length).toBe(1);
  });
  it("each request says how far back this PC's copy goes, so nothing the phone sent late is left out", async () => {
    await s.history();
    await s.phone();
    const first = r.calls.find((c) => c.op === "olderFromPhone" && c.args[0] === DAN)!;
    expect((first.args[1] as { below: number }).below).toBe(r.msgs[DAN][0].t);
  });
  it("stopped (AI search turned off or deleted) while waiting for the phone: the pass ends there", async () => {
    r.chats.push(chat("972500000003@c.us", "Third", 1000));
    r.msgs["972500000003@c.us"] = [m("972500000003@c.us", "t1", Date.now() - 5 * 86_400_000)];
    r.phone["972500000003@c.us"] = [m("972500000003@c.us", "third-0y", at(0, 3))];
    await s.history();
    r.silent = 3;
    s = new ArchiveSync(r, () => a, { busy: () => false });
    const run = s.phone();
    for (let i = 0; i < 200 && s.progress().phone.waiting?.why !== "phone"; i++) await new Promise((res) => setTimeout(res, 5));
    const before = r.calls.length;
    s.stop();
    await Promise.race([run, new Promise((_, rej) => setTimeout(() => rej(new Error("still waiting")), 500))]);
    expect(r.calls.length).toBe(before);
    expect(a.getKv("phone.v5.done")).toBeFalsy();
  });
  it("a pass for an archive that was replaced meanwhile ends, and writes nothing into the new one", async () => {
    await s.history();
    let cur = a;
    const other = Archive.open(path.join(dir, "other.db"), Buffer.alloc(32, 2));
    s = new ArchiveSync(r, () => cur, { busy: () => false, sleep: async () => {} });
    r.onLetGo = () => (cur = other);
    await s.phone();
    expect(other.getKv("phone.v5.state")).toBeFalsy();
    expect(other.getKv("phone.v5.done")).toBeFalsy();
    expect(other.stats().messages).toBe(0);
    other.close();
  });
  it("waiting 10 minutes for the phone: says so, and Continue tries again now", async () => {
    r.chats.push(chat("972500000003@c.us", "Third", 1000));
    r.msgs["972500000003@c.us"] = [m("972500000003@c.us", "t1", Date.now() - 5 * 86_400_000)];
    r.phone["972500000003@c.us"] = [m("972500000003@c.us", "third-0y", at(0, 3))];
    await s.history();
    r.silent = 3;
    let woke = false;
    // a real wait, ended by Continue
    s = new ArchiveSync(r, () => a, { busy: () => false });
    const run = s.phone();
    for (let i = 0; i < 200 && s.progress().phone.waiting?.why !== "phone"; i++) await new Promise((res) => setTimeout(res, 5));
    expect(s.progress().phone.waiting).toMatchObject({ why: "phone" });
    expect(s.progress().phone.waiting!.until - Date.now()).toBeGreaterThan(9 * 60_000);
    woke = await s.continuePhone();
    await run;
    expect(woke).toBe(true);
    expect(a.search({ words: ["board-2y"] }).length).toBe(1);
  });
  it("WhatsApp's pause: Continue lifts it and asks again now", async () => {
    await s.history();
    r.paused = 1000; // on until lifted
    // the long wait (WhatsApp's pause) never ends by itself here; the short gaps between requests do
    s = new ArchiveSync(r, () => a, { busy: () => false, sleep: (ms) => (ms >= 60_000 ? new Promise(() => {}) : Promise.resolve()) });
    const run = s.phone();
    for (let i = 0; i < 200 && s.progress().phone.waiting?.why !== "whatsapp"; i++) await new Promise((res) => setTimeout(res, 5));
    expect(s.progress().phone.waiting).toMatchObject({ why: "whatsapp" });
    const woke = await s.continuePhone();
    await run;
    expect(woke).toBe(true);
    expect(r.calls.filter((c) => c.op === "phoneUnpause").length).toBe(1);
    expect(a.search({ words: ["board-2y"] }).length).toBe(1);
  });
  it("waiting for the phone (not WhatsApp's pause): Continue lifts nothing", async () => {
    await s.history();
    r.silent = 3;
    s = new ArchiveSync(r, () => a, { busy: () => false });
    const run = s.phone();
    for (let i = 0; i < 200 && s.progress().phone.waiting?.why !== "phone"; i++) await new Promise((res) => setTimeout(res, 5));
    await s.continuePhone();
    await run;
    expect(r.calls.filter((c) => c.op === "phoneUnpause")).toEqual([]);
  });
  it("turned off: stops where it is; turned on again: carries on from there", async () => {
    let on = true;
    s = new ArchiveSync(r, () => a, { busy: () => false, sleep: async () => {}, phoneOn: () => on });
    await s.history();
    r.onLetGo = (id) => id === BOARD && (on = false);
    await s.phone();
    expect(asked()).toEqual([BOARD]);
    expect(s.progress().phone.finishedAt).toBe(0);
    r.calls.length = 0;
    r.onLetGo = () => {};
    on = true;
    await s.phone();
    expect(asked()[0]).toBe(DAN);
    expect(s.progress().phone.finishedAt).toBeGreaterThan(0);
  });
  it("turned off: not started", async () => {
    s = new ArchiveSync(r, () => a, { busy: () => false, sleep: async () => {}, phoneOn: () => false });
    await s.history();
    await s.phone();
    expect(asked()).toEqual([]);
  });
  it("1.5.0's and 1.5.1's lists of finished chats aren't trusted (they were wrong): every chat is asked again", async () => {
    a.setKv("phone.v1.chats", JSON.stringify([DAN, BOARD]));
    a.setKv("phone.v1.done", "1");
    a.setKv("phone.v2.done", "1");
    a.setKv("phone.v2.state", JSON.stringify({ start: Date.now(), layer: 13, done: [], finished: [DAN, BOARD] }));
    a.setKv("phone.v3.done", "1");
    a.setKv("phone.v3.state", JSON.stringify({ start: Date.now(), layer: 13, done: [], finished: [DAN, BOARD] }));
    await s.history();
    await s.phone();
    expect(asked()).toContain(DAN);
    expect(a.search({ words: ["board-2y"] }).length).toBe(1);
  });
  it("keeps a diary of what it did with each chat (no names or numbers), and a dry run asks and saves nothing", async () => {
    const diary: Record<string, unknown>[] = [];
    s = new ArchiveSync(r, () => a, { busy: () => false, sleep: async () => {}, log: (e) => diary.push(e), dry: true });
    await s.history();
    await s.phone();
    expect(diary[0]).toMatchObject({ pass: "start", dry: true, chats: 2 });
    expect(diary.some((e) => e.chat === 1 && e.res === "silent")).toBe(true);
    expect(JSON.stringify(diary)).not.toMatch(/Dan|Board|9725/);
    expect(r.calls.filter((c) => c.op === "olderFromPhone").every((c) => (c.args[1] as { dry?: boolean }).dry)).toBe(true);
    expect(a.getKv("phone.v5.state")).toBeFalsy();
    expect(s.progress().phone.finishedAt).toBe(0);
  });
  it("a chat with nothing kept on this PC isn't asked (the phone ignores those requests): no waits because of it", async () => {
    for (const id of ["972500000021@c.us", "972500000022@c.us", "972500000023@c.us"]) {
      r.chats.push(chat(id, id, 1));
      r.phone[id] = [m(id, id + "-old", at(1, 1))];
    }
    await s.history();
    r.calls.length = 0;
    await s.phone();
    expect(asked().some((id) => String(id).startsWith("9725000000"))).toBe(false);
    expect(slept).not.toContain(600_000);
    expect(s.progress().phone.finishedAt).toBeGreaterThan(0);
  });
  it("WhatsApp has the feature off: stops, and tries again at the next start", async () => {
    await s.history();
    r.off = true;
    await s.phone();
    expect(asked()).toEqual([BOARD]);
    expect(s.progress().phone.finishedAt).toBe(0);
  });
});
