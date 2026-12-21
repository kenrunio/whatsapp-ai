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
