// Runs under Electron's Node (npm test): the SQLCipher add-on needs it.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Archive, deleteArchive, timeText } from "../src/main/archive/db";
import { BgChat, BgMsg, DEFAULT_MAP } from "../src/shared/bg";

const KEY = Buffer.alloc(32, 7);
let dir: string;
let file: string;
let a: Archive;

const chat = (id: string, name: string, o: Partial<BgChat> = {}): BgChat => ({ id, name, isGroup: id.endsWith("@g.us"), unread: 0, archived: false, muted: false, pinned: false, ephemeral: false, t: 0, phone: id.endsWith("@c.us") ? id.split("@")[0] : "", ...o });
let n = 0;
const msg = (chatId: string, text: string, o: Partial<BgMsg> = {}): BgMsg => ({ id: `M${++n}`, chatId, fromMe: false, sender: chatId, senderName: "Dan Amir", t: Date.UTC(2026, 11, 14, 18, 15), kind: "text", text, quotedId: "", forwarded: false, mentions: [], edited: false, viewOnce: false, ...o });
const DAN = "972501234567@c.us";
const BOARD = "120363001@g.us";

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "waai-archive-"));
  file = path.join(dir, "archive.db");
  a = Archive.open(file, KEY);
  a.upsertChat(chat(DAN, "Dan Amir"));
  a.upsertChat(chat(BOARD, "Board 2027"));
});
afterEach(() => {
  try {
    a.close();
  } catch {
    // closed by the test
  }
  rmSync(dir, { recursive: true, force: true });
});

describe("the archive file", () => {
  it("is encrypted: no readable text in it", () => {
    a.addMessage(msg(DAN, "the tickets for Doomsday are at 20:15"));
    a.close();
    const raw = readFileSync(file).toString("latin1");
    expect(raw).not.toContain("CREATE TABLE");
    expect(raw).not.toContain("Doomsday");
    expect(raw).not.toContain("SQLite format 3");
  });
  it("won't open with another key", () => {
    a.close();
    expect(() => Archive.open(file, Buffer.alloc(32, 8))).toThrow();
    a = Archive.open(file, KEY);
    expect(a.stats().chats).toBe(2);
  });
  it("can be deleted", () => {
    a.close();
    deleteArchive(file);
    a = Archive.open(file, KEY);
    expect(a.stats()).toEqual({ messages: 0, chats: 0, since: null, typical: null });
  });
});

describe("how far back it goes", () => {
  const day = (m: number, d: number) => Date.UTC(2026, m, d, 12);
  const fill = (chatId: string, from: number, n: number) => {
    for (let i = 0; i < n; i++) a.addMessage(msg(chatId, `m${i}`, { t: from + i * 3600_000 }));
  };
  it("typically: the middle one of the chats' earliest messages, counting chats of 20 messages or more", () => {
    fill("a@c.us", day(7, 10), 25);
    fill("b@c.us", day(7, 14), 25);
    fill("c@c.us", day(7, 20), 25);
    fill("d@c.us", day(3, 1), 3); // a chat WhatsApp Web kept only a little of: left out
    const s = a.stats();
    expect(s.since).toBe(day(3, 1));
    expect(s.typical).toBe(day(7, 14));
  });
  it("no chat that big: the chats of two or more messages", () => {
    fill("a@c.us", day(7, 10), 2);
    fill("b@c.us", day(7, 20), 2);
    fill("c@c.us", day(1, 1), 1);
    expect(a.stats().typical).toBe(day(7, 10));
  });
});

describe("messages", () => {
  it("each message is kept once", () => {
    const m = msg(DAN, "hello");
    expect(a.addMessage(m)).toBe(true);
    expect(a.addMessage(m)).toBe(false);
    expect(a.stats().messages).toBe(1);
    expect(a.newestT(DAN)).toBe(m.t);
    expect(a.newestT(BOARD)).toBe(0);
  });
  it("view-once messages and disappearing-message chats are not kept", () => {
    expect(a.addMessage(msg(DAN, "secret", { viewOnce: true }))).toBe(false);
    a.upsertChat(chat("972509@c.us", "Temp", { ephemeral: true }));
    expect(a.addMessage(msg("972509@c.us", "gone soon"))).toBe(false);
    expect(a.stats().messages).toBe(0);
  });
  it("finds a Hebrew word inside a longer one", () => {
    a.addMessage(msg(DAN, "קניתי את והכרטיסים לסרט"));
    const hits = a.search({ words: ["כרטיס"] });
    expect(hits.map((h) => h.text)).toEqual(["קניתי את והכרטיסים לסרט"]);
    expect(hits[0]).toMatchObject({ chat: "Dan Amir", chatId: DAN, sender: "Dan Amir", mine: false, time: timeText(Date.UTC(2026, 11, 14, 18, 15)) });
    expect(timeText(new Date(2026, 11, 14, 20, 5).getTime())).toBe("2026-12-14 20:05");
  });
  it("words are OR'd, short words work, quotes are harmless", () => {
    a.addMessage(msg(DAN, "movie tickets"));
    a.addMessage(msg(DAN, "go to TA now"));
    a.addMessage(msg(DAN, 'he said "hi" OR NOT'));
    expect(a.search({ words: ["tickets", "TA"] }).length).toBe(2);
    expect(a.search({ words: ['"hi"'] }).length).toBe(1);
    expect(a.search({ words: ["NOT"] }).length).toBe(1);
  });
  it("an edit replaces the text", () => {
    const m = msg(DAN, "meet at the cinema");
    a.addMessage(m);
    a.edit({ ...m, text: "meet at the restaurant", edited: true });
    expect(a.search({ words: ["cinema"] })).toEqual([]);
    expect(a.search({ words: ["restaurant"] }).length).toBe(1);
  });
  it("deleted for everyone: the text goes", () => {
    const m = msg(DAN, "oops wrong chat");
    a.addMessage(m);
    a.revoke(DAN, m.id);
    expect(a.search({ words: ["oops"] })).toEqual([]);
    expect(a.around(DAN, m.id)[0].text).toBe("(deleted)");
  });
  it("filters: person, chat, time, mine", () => {
    a.addMessage(msg(DAN, "budget from Dan", { t: Date.UTC(2026, 0, 5) }));
    a.addMessage(msg(BOARD, "budget in the board", { sender: "972500000009@c.us", senderName: "Ehud", t: Date.UTC(2026, 5, 5) }));
    a.addMessage(msg(BOARD, "my budget note", { fromMe: true, sender: "me", senderName: "", t: Date.UTC(2026, 6, 5) }));
    expect(a.search({ words: ["budget"], person: "ehud" }).map((h) => h.sender)).toEqual(["Ehud"]);
    expect(a.search({ words: ["budget"], chat: "board" }).length).toBe(2);
    expect(a.search({ words: ["budget"], fromMs: Date.UTC(2026, 3, 1) }).length).toBe(2);
    expect(a.search({ words: ["budget"], toMs: Date.UTC(2026, 3, 1) }).length).toBe(1);
    expect(a.search({ words: ["budget"], mine: true }).map((h) => h.mine)).toEqual([true]);
    // a person filter also matches the chat with them
    expect(a.search({ words: ["budget"], person: "dan amir" }).length).toBe(1);
  });
  it("newest first, at most 50 hits and 8,000 characters", () => {
    for (let i = 0; i < 80; i++) a.addMessage(msg(DAN, `ticket ${i} ${"x".repeat(300)}`, { t: Date.UTC(2026, 0, 1) + i * 60_000 }));
    const hits = a.search({ words: ["ticket"] });
    expect(hits.length).toBeLessThanOrEqual(50);
    expect(hits.reduce((s, h) => s + h.text.length, 0)).toBeLessThanOrEqual(8000);
    expect(hits[0].text).toMatch(/^ticket 79/);
  });
  it("left-out chats never show in search", () => {
    a.addMessage(msg(BOARD, "private board budget"));
    a.excluded.add(BOARD);
    expect(a.search({ words: ["budget"] })).toEqual([]);
    expect(a.around(BOARD, null)).toEqual([]);
    expect(a.listChats({}).map((c) => c.id)).not.toContain(BOARD);
  });
  it("around a message, oldest first", () => {
    const ids = [1, 2, 3, 4, 5].map((i) => {
      const m = msg(DAN, `line ${i}`, { t: Date.UTC(2026, 0, 1, 10, i) });
      a.addMessage(m);
      return m.id;
    });
    expect(a.around(DAN, ids[2], undefined, undefined, 1, 1).map((h) => h.text)).toEqual(["line 2", "line 3", "line 4"]);
    expect(a.around(DAN, null, Date.UTC(2026, 0, 1, 10, 4)).map((h) => h.text)).toEqual(["line 4", "line 5"]);
  });
  it("lists chats by name and when he spoke with someone", () => {
    a.addMessage(msg(DAN, "x", { t: Date.UTC(2026, 0, 1) }));
    const rows = a.listChats({ name: "dan" });
    expect(rows).toMatchObject([{ id: DAN, name: "Dan Amir", messages: 1, isGroup: false }]);
    expect(a.listChats({ person: "dan amir" }).map((r) => r.id)).toEqual([DAN]);
    a.addMessage(msg(BOARD, "y", { t: Date.UTC(2026, 6, 1), senderName: "Ehud" }));
    expect(a.listChats({ fromMs: Date.UTC(2026, 3, 1), name: "o" }).map((r) => r.id)).toEqual([BOARD]);
    expect(a.listChats({ fromMs: Date.UTC(2025, 3, 1), toMs: Date.UTC(2026, 3, 1), person: "dan" }).map((r) => r.id)).toEqual([DAN]);
  });
});

describe("editing a note", () => {
  it("keeps whether he asked for it or the assistant noted it", () => {
    const n = a.addNote("Dan's son is Ben", "learned");
    expect(a.editNote(n.id, "Dan's son is Benny")).toBe(true);
    expect(a.notes()).toMatchObject([{ id: n.id, text: "Dan's son is Benny", kind: "learned" }]);
  });
});

describe("recent messages", () => {
  it("the newest text messages, for checking a reading map", () => {
    a.addMessage(msg(DAN, "older", { t: 1 }));
    a.addMessage(msg(DAN, "", { kind: "photo", t: 2 }));
    a.addMessage(msg(DAN, "newer", { t: 3 }));
    expect(a.recentMessages(5).map((m) => m.text)).toEqual(["newer", "older"]);
    expect(a.recentMessages(1)[0]).toMatchObject({ chatId: DAN, text: "newer" });
  });
  it("only since a time: older ones (fetched from the phone) aren't in WhatsApp's memory to check against", () => {
    a.addMessage(msg(DAN, "from the phone", { t: 1000 }));
    a.addMessage(msg(DAN, "this week", { t: 5000 }));
    expect(a.recentMessages(5, 2000).map((m) => m.text)).toEqual(["this week"]);
  });
});

describe("notes and the reading map", () => {
  it("notes round-trip", () => {
    const n1 = a.addNote("My son is Ben", "asked");
    a.addNote("Dan is my accountant", "learned");
    expect(a.notes().map((x) => [x.text, x.kind])).toEqual([
      ["My son is Ben", "asked"],
      ["Dan is my accountant", "learned"],
    ]);
    expect(a.removeNote(n1.id)).toBe(true);
    expect(a.removeNote(n1.id)).toBe(false);
    expect(a.notes().length).toBe(1);
  });
  it("the map round-trips", () => {
    expect(a.getMap()).toBeNull();
    a.setMap({ ...DEFAULT_MAP, madeFor: "2.3000.1" });
    expect(a.getMap()?.madeFor).toBe("2.3000.1");
  });
  it("key/value", () => {
    a.setKv("history.done", "1");
    expect(a.getKv("history.done")).toBe("1");
    expect(a.getKv("nothing")).toBeNull();
  });
});
