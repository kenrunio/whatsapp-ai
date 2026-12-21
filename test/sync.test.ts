// Runs under Electron's Node (npm test): the SQLCipher add-on needs it.
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Archive } from "../src/main/archive/db";
import { ArchiveSync } from "../src/main/archive/sync";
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
      const [id] = args as [string];
      if (this.off) return { off: true, more: false, answered: false, msgs: [] } as T;
      const left = this.phone[id] ?? [];
      if (!left.length) return { off: false, more: false, answered: false, msgs: [] } as T;
      if (this.silent > 0) {
        this.silent--;
        return { off: false, more: true, answered: false, msgs: [] } as T;
      }
      const msgs = left.splice(-2);
      return { off: false, more: left.length > 0, answered: true, msgs } as T;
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
  it("history waits while WhatsApp AI is busy", async () => {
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

describe("older messages from the phone", () => {
  const slept: number[] = [];
  const old = (chatId: string, n: number) => Array.from({ length: n }, (_, i) => msg(chatId, `${chatId}-old${i}`, Date.now() - (400 - i) * 86_400_000));
  beforeEach(() => {
    slept.length = 0;
    s = new ArchiveSync(r, () => a, { busy: () => false, sleep: async (ms) => void slept.push(ms) });
    // Board is the busiest: asked first
    r.msgs[BOARD].push(msg(BOARD, "b2", 2100), msg(BOARD, "b3", 2200));
    r.phone = { [DAN]: old(DAN, 3), [BOARD]: old(BOARD, 5) };
  });
  const asked = () => r.calls.filter((c) => c.op === "olderFromPhone").map((c) => c.args[0]);
  it("only once the history WhatsApp Web holds is read", async () => {
    await s.phone();
    expect(asked()).toEqual([]);
  });
  it("busiest chat first, each until the phone has nothing older; all stored; then not again", async () => {
    await s.history();
    await s.phone();
    expect([...new Set(asked())]).toEqual([BOARD, DAN]);
    expect(asked().filter((id) => id === BOARD)).toHaveLength(3);
    expect(a.search({ words: ["old4"] }).length).toBe(1);
    expect(r.calls.filter((c) => c.op === "letGo").map((c) => c.args[0])).toEqual([BOARD, DAN]);
    expect(s.progress().phone).toMatchObject({ done: 2, total: 2 });
    expect(s.progress().phone.finishedAt).toBeGreaterThan(0);
    r.calls.length = 0;
    await s.phone();
    expect(asked()).toEqual([]);
  });
  it("carries on after a restart: a chat done isn't asked again", async () => {
    await s.history();
    r.onLetGo = (id) => id === BOARD && s.stop();
    await s.phone();
    r.calls.length = 0;
    r.onLetGo = () => {};
    const again = new ArchiveSync(r, () => a, { busy: () => false, sleep: async () => {} });
    await again.phone();
    expect([...new Set(asked())]).toEqual([DAN]);
  });
  it("the phone doesn't answer three chats in a row (off, no signal): waits 10 minutes, then asks again", async () => {
    r.chats.push(chat("972500000003@c.us", "Third", 1000));
    r.msgs["972500000003@c.us"] = [msg("972500000003@c.us", "t1", 900)];
    r.phone["972500000003@c.us"] = old("972500000003@c.us", 2);
    await s.history();
    r.silent = 6; // two unanswered requests per chat, three chats
    await s.phone();
    expect(slept).toContain(600_000);
    expect(a.search({ words: ["old4"] }).length).toBe(1); // Board's, after the wait
    expect(s.progress().phone.finishedAt).toBeGreaterThan(0);
  });
  it("the phone stops answering partway through a chat: that chat isn't done, it's asked again", async () => {
    await s.history();
    let n = 0;
    const call = r.call.bind(r);
    r.call = (async (op: string, ...args: unknown[]) => {
      if (op === "olderFromPhone" && args[0] === BOARD && ++n >= 2 && n <= 3) return { off: false, more: true, answered: false, msgs: [] };
      return call(op, ...args);
    }) as typeof r.call;
    await s.phone();
    expect(s.progress().phone.finishedAt).toBe(0);
    await s.phone();
    expect(a.search({ words: ["old4"] }).length).toBe(1);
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
