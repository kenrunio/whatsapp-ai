// The WhatsApp archive: an encrypted SQLite file (SQLCipher, through better-sqlite3-multiple-ciphers)
// with a trigram word index, so a word is found inside longer ones ("כרטיס" in "והכרטיסים"). Text
// only: a voice message or photo is kept as such, with its caption. View-once messages and chats with
// disappearing messages are never kept; a message deleted for everyone loses its text.
// The key is random, kept with the other secrets (Windows-encrypted, src/main/settings.ts).
// Design: docs/superpowers/specs/2026-12-21-background-reading-design.md §2–3.

import Database from "better-sqlite3-multiple-ciphers";
import { rmSync } from "node:fs";

import type { BgChat, BgMsg, ReadingMap } from "../../shared/bg";

export interface SearchQuery {
  words: string[];
  /** part of the sender's name (or the name of a one-to-one chat) */
  person?: string;
  /** part of the chat's name */
  chat?: string;
  fromMs?: number;
  toMs?: number;
  /** only his own messages */
  mine?: boolean;
  limit?: number;
}

export interface Hit {
  chat: string;
  chatId: string;
  id: string;
  sender: string;
  /** local time, "2026-12-14 20:15" */
  time: string;
  text: string;
  mine: boolean;
}

export interface ChatRow {
  id: string;
  name: string;
  isGroup: boolean;
  messages: number;
  first: string;
  last: string;
}

export interface Note {
  id: number;
  text: string;
  /** asked = he told it to remember; learned = it noticed */
  kind: "asked" | "learned";
  created: number;
}

export const MAX_HITS = 50;
export const MAX_CHARS = 8000;
const MAX_HIT_TEXT = 1200;

const pad = (n: number) => String(n).padStart(2, "0");
export function timeText(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const like = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const ftsWord = (w: string) => `"${w.replace(/"/g, '""')}"`;

interface Row {
  rowid: number;
  chat_id: string;
  id: string;
  from_me: number;
  sender_name: string;
  sender: string;
  t: number;
  kind: string;
  text: string;
  chat_name: string;
}

export function deleteArchive(file: string) {
  for (const f of [file, `${file}-wal`, `${file}-shm`, `${file}-journal`]) rmSync(f, { force: true });
}

export class Archive {
  /** chats he left out of search (Personal Settings) */
  readonly excluded = new Set<string>();
  /** his own groups (the assistant's, the summaries'): never searched or listed */
  readonly own = new Set<string>();

  private constructor(private db: Database.Database) {}

  static open(file: string, key: Buffer): Archive {
    if (key.length !== 32) throw new Error("The archive key must be 32 bytes.");
    const db = new Database(file);
    try {
      db.pragma("cipher='sqlcipher'");
      db.pragma("legacy=4");
      db.pragma(`key="x'${key.toString("hex")}'"`);
      // fails here with "file is not a database" when the key is wrong
      db.prepare("SELECT count(*) FROM sqlite_master").get();
      db.pragma("journal_mode=WAL");
      db.pragma("synchronous=NORMAL");
      db.exec(`
        CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY, name TEXT NOT NULL, is_group INTEGER NOT NULL, phone TEXT NOT NULL DEFAULT '', ephemeral INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS messages (
          rowid INTEGER PRIMARY KEY, chat_id TEXT NOT NULL, id TEXT NOT NULL, from_me INTEGER NOT NULL, sender TEXT NOT NULL,
          sender_name TEXT NOT NULL, t INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, quoted_id TEXT NOT NULL DEFAULT '',
          forwarded INTEGER NOT NULL DEFAULT 0, edited INTEGER NOT NULL DEFAULT 0, UNIQUE (chat_id, id));
        CREATE INDEX IF NOT EXISTS messages_chat_t ON messages (chat_id, t);
        CREATE INDEX IF NOT EXISTS messages_t ON messages (t);
        CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(text, content='messages', content_rowid='rowid', tokenize='trigram remove_diacritics 1');
        CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN INSERT INTO fts(rowid, text) VALUES (new.rowid, new.text); END;
        CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN INSERT INTO fts(fts, rowid, text) VALUES ('delete', old.rowid, old.text); END;
        CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE OF text ON messages BEGIN
          INSERT INTO fts(fts, rowid, text) VALUES ('delete', old.rowid, old.text); INSERT INTO fts(rowid, text) VALUES (new.rowid, new.text); END;
        CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, text TEXT NOT NULL, kind TEXT NOT NULL, created INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      `);
    } catch (e) {
      db.close();
      throw e;
    }
    return new Archive(db);
  }

  close() {
    this.db.close();
  }

  upsertChat(c: BgChat) {
    this.db
      .prepare("INSERT INTO chats (id, name, is_group, phone, ephemeral) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET name = excluded.name, is_group = excluded.is_group, phone = excluded.phone, ephemeral = excluded.ephemeral")
      .run(c.id, c.name, c.isGroup ? 1 : 0, c.phone, c.ephemeral ? 1 : 0);
  }

  /** false = already there, or not kept (view once, disappearing messages) */
  addMessage(m: BgMsg): boolean {
    if (m.viewOnce || !m.id || !m.chatId) return false;
    const chat = this.db.prepare("SELECT ephemeral FROM chats WHERE id = ?").get(m.chatId) as { ephemeral: number } | undefined;
    if (chat?.ephemeral) return false;
    if (!chat) this.db.prepare("INSERT OR IGNORE INTO chats (id, name, is_group) VALUES (?, ?, ?)").run(m.chatId, m.chatId.split("@")[0], m.chatId.endsWith("@g.us") ? 1 : 0);
    const r = this.db
      // stored once; one stored with empty text (read while reading was broken) gets its text
      .prepare(
        "INSERT INTO messages (chat_id, id, from_me, sender, sender_name, t, kind, text, quoted_id, forwarded, edited) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
          "ON CONFLICT (chat_id, id) DO UPDATE SET text = excluded.text WHERE messages.text = '' AND excluded.text != '' AND messages.kind != 'deleted'",
      )
      .run(m.chatId, m.id, m.fromMe ? 1 : 0, m.sender, m.senderName, Math.round(m.t), m.kind === "deleted" ? "deleted" : m.kind, m.kind === "deleted" ? "" : m.text, m.quotedId, m.forwarded ? 1 : 0, m.edited ? 1 : 0);
    return r.changes > 0;
  }

  edit(m: BgMsg) {
    this.db.prepare("UPDATE messages SET text = ?, edited = 1 WHERE chat_id = ? AND id = ?").run(m.text, m.chatId, m.id);
  }

  revoke(chatId: string, id: string) {
    this.db.prepare("UPDATE messages SET text = '', kind = 'deleted' WHERE chat_id = ? AND id = ?").run(chatId, id);
  }

  /** the newest message kept for a chat, ms (0 = none) */
  /** how many messages each chat has (its busyness) */
  messageCounts(): Map<string, number> {
    const rows = this.db.prepare("SELECT chat_id AS id, count(*) AS n FROM messages GROUP BY chat_id").all() as { id: string; n: number }[];
    return new Map(rows.map((r) => [r.id, r.n]));
  }

  /** its oldest message's time (0 = none) */
  /** chats kept (disappearing-message chats aside) */
  chatCount(): number {
    return (this.db.prepare("SELECT count(*) AS n FROM chats WHERE ephemeral = 0").get() as { n: number }).n;
  }

  oldestT(chatId: string): number {
    const r = this.db.prepare("SELECT min(t) AS t FROM messages WHERE chat_id = ?").get(chatId) as { t: number | null };
    return r.t ?? 0;
  }

  newestT(chatId: string): number {
    const r = this.db.prepare("SELECT max(t) AS t FROM messages WHERE chat_id = ?").get(chatId) as { t: number | null };
    return r.t ?? 0;
  }

  private excludedSql(col: string, params: unknown[]): string {
    const out = [...this.excluded, ...this.own];
    if (!out.length) return "";
    params.push(...out);
    return ` AND ${col} NOT IN (${out.map(() => "?").join(",")})`;
  }

  private hits(rows: Row[]): Hit[] {
    const out: Hit[] = [];
    let chars = 0;
    for (const r of rows) {
      let text = r.kind === "deleted" ? "(deleted)" : r.kind === "text" ? r.text : r.text ? `(${r.kind}) ${r.text}` : `(${r.kind})`;
      if (text.length > MAX_HIT_TEXT) text = `${text.slice(0, MAX_HIT_TEXT)}…`;
      if (chars + text.length > MAX_CHARS && out.length) break;
      chars += text.length;
      out.push({
        chat: r.chat_name,
        chatId: r.chat_id,
        id: r.id,
        sender: r.from_me ? "You" : r.sender_name || r.sender.split("@")[0],
        time: timeText(r.t),
        text,
        mine: !!r.from_me,
      });
    }
    return out;
  }

  search(q: SearchQuery): Hit[] {
    const words = q.words.map((w) => w.trim()).filter(Boolean).slice(0, 12);
    const params: unknown[] = [];
    const conds: string[] = [];
    const long = words.filter((w) => [...w.replace(/"/g, "")].length >= 3);
    const short = words.filter((w) => !long.includes(w));
    const any: string[] = [];
    if (long.length) {
      any.push("m.rowid IN (SELECT rowid FROM fts WHERE fts MATCH ?)");
      params.push(long.map(ftsWord).join(" OR "));
    }
    for (const w of short) {
      any.push("m.text LIKE ? ESCAPE '\\'");
      params.push(like(w));
    }
    if (any.length) conds.push(`(${any.join(" OR ")})`);
    if (q.person?.trim()) {
      conds.push("(m.sender_name LIKE ? ESCAPE '\\' OR (c.is_group = 0 AND c.name LIKE ? ESCAPE '\\'))");
      params.push(like(q.person.trim()), like(q.person.trim()));
    }
    if (q.chat?.trim()) {
      conds.push("c.name LIKE ? ESCAPE '\\'");
      params.push(like(q.chat.trim()));
    }
    if (q.fromMs) {
      conds.push("m.t >= ?");
      params.push(q.fromMs);
    }
    if (q.toMs) {
      conds.push("m.t <= ?");
      params.push(q.toMs);
    }
    if (q.mine) conds.push("m.from_me = 1");
    if (!conds.length) return [];
    let sql = `SELECT m.*, c.name AS chat_name FROM messages m JOIN chats c ON c.id = m.chat_id WHERE ${conds.join(" AND ")}`;
    sql += this.excludedSql("m.chat_id", params);
    sql += " ORDER BY m.t DESC LIMIT ?";
    params.push(Math.min(Math.max(1, q.limit ?? MAX_HITS), MAX_HITS));
    return this.hits(this.db.prepare(sql).all(...params) as Row[]);
  }

  /** Messages around one (by id), or from a time, oldest first. */
  around(chatId: string, id: string | null, fromMs?: number, toMs?: number, before = 10, after = 10): Hit[] {
    if (this.excluded.has(chatId) || this.own.has(chatId)) return [];
    const base = "SELECT m.*, c.name AS chat_name FROM messages m JOIN chats c ON c.id = m.chat_id WHERE m.chat_id = ?";
    before = Math.min(Math.max(0, before), 40);
    after = Math.min(Math.max(0, after), 40);
    if (id) {
      const at = this.db.prepare("SELECT t, rowid FROM messages WHERE chat_id = ? AND id = ?").get(chatId, id) as { t: number; rowid: number } | undefined;
      if (!at) return [];
      const older = this.db.prepare(`${base} AND (m.t < ? OR (m.t = ? AND m.rowid < ?)) ORDER BY m.t DESC, m.rowid DESC LIMIT ?`).all(chatId, at.t, at.t, at.rowid, before) as Row[];
      const newer = this.db.prepare(`${base} AND (m.t > ? OR (m.t = ? AND m.rowid >= ?)) ORDER BY m.t, m.rowid LIMIT ?`).all(chatId, at.t, at.t, at.rowid, after + 1) as Row[];
      return this.hits([...older.reverse(), ...newer]);
    }
    const rows = this.db.prepare(`${base} AND m.t >= ? AND m.t <= ? ORDER BY m.t, m.rowid LIMIT ?`).all(chatId, fromMs ?? 0, toMs ?? Number.MAX_SAFE_INTEGER, before + after) as Row[];
    return this.hits(rows);
  }

  listChats(q: { name?: string; person?: string; fromMs?: number; toMs?: number }): ChatRow[] {
    const params: unknown[] = [];
    const conds: string[] = ["1"];
    if (q.name?.trim()) {
      conds.push("c.name LIKE ? ESCAPE '\\'");
      params.push(like(q.name.trim()));
    }
    if (q.person?.trim()) {
      conds.push("((c.is_group = 0 AND c.name LIKE ? ESCAPE '\\') OR EXISTS (SELECT 1 FROM messages p WHERE p.chat_id = c.id AND p.sender_name LIKE ? ESCAPE '\\'))");
      params.push(like(q.person.trim()), like(q.person.trim()));
    }
    // the time filter goes in the join, so its values come before the WHERE clause's
    const joinParams: unknown[] = [];
    let sql = `SELECT c.id, c.name, c.is_group, count(m.rowid) AS n, min(m.t) AS first, max(m.t) AS last FROM chats c JOIN messages m ON m.chat_id = c.id`;
    if (q.fromMs) {
      sql += " AND m.t >= ?";
      joinParams.push(q.fromMs);
    }
    if (q.toMs) {
      sql += " AND m.t <= ?";
      joinParams.push(q.toMs);
    }
    params.unshift(...joinParams);
    sql += ` WHERE ${conds.join(" AND ")}`;
    sql += this.excludedSql("c.id", params);
    sql += " GROUP BY c.id ORDER BY last DESC LIMIT 50";
    const rows = this.db.prepare(sql).all(...params) as { id: string; name: string; is_group: number; n: number; first: number; last: number }[];
    return rows.map((r) => ({ id: r.id, name: r.name, isGroup: !!r.is_group, messages: r.n, first: timeText(r.first), last: timeText(r.last) }));
  }

  /** The newest text messages kept (what self-healing checks a new map against). */
  /** the newest text messages (since sinceMs), for checking a reading map against what WhatsApp holds */
  recentMessages(n: number, sinceMs = 0): { id: string; chatId: string; text: string; fromMe: boolean }[] {
    const rows = this.db.prepare("SELECT id, chat_id AS chatId, text, from_me AS fromMe FROM messages WHERE kind = 'text' AND text != '' AND t >= ? ORDER BY t DESC LIMIT ?").all(sinceMs, Math.max(1, Math.min(n, 1000))) as { id: string; chatId: string; text: string; fromMe: number }[];
    return rows.map((r) => ({ ...r, fromMe: !!r.fromMe }));
  }

  /** since: the oldest message; typical: how far back the chats typically go, the middle one of the
   *  chats' earliest messages (chats of 20+ messages, else 2+: where WhatsApp Web kept only a chat's last
   *  message, its date says nothing about how far back it goes) */
  stats(): { messages: number; chats: number; since: number | null; typical: number | null } {
    const m = this.db.prepare("SELECT count(*) AS n, min(t) AS since FROM messages").get() as { n: number; since: number | null };
    const c = this.db.prepare("SELECT count(*) AS n FROM chats").get() as { n: number };
    const firsts = (least: number) =>
      (this.db.prepare("SELECT min(t) AS t FROM messages GROUP BY chat_id HAVING count(*) >= ? ORDER BY 1").all(least) as { t: number }[]).map((r) => r.t);
    const f = firsts(20).length ? firsts(20) : firsts(2);
    return { messages: m.n, chats: c.n, since: m.since, typical: f.length ? f[Math.floor((f.length - 1) / 2)] : null };
  }

  notes(): Note[] {
    return this.db.prepare("SELECT id, text, kind, created FROM notes ORDER BY id").all() as Note[];
  }

  addNote(text: string, kind: "asked" | "learned"): Note {
    const created = Date.now();
    const r = this.db.prepare("INSERT INTO notes (text, kind, created) VALUES (?, ?, ?)").run(text, kind, created);
    return { id: Number(r.lastInsertRowid), text, kind, created };
  }

  /** Personal Settings › Edit: the text changes, whether he asked for it or it was noted stays. */
  editNote(id: number, text: string): boolean {
    return this.db.prepare("UPDATE notes SET text = ? WHERE id = ?").run(text, id).changes > 0;
  }

  removeNote(id: number): boolean {
    return this.db.prepare("DELETE FROM notes WHERE id = ?").run(id).changes > 0;
  }

  getKv(k: string): string | null {
    const r = this.db.prepare("SELECT v FROM kv WHERE k = ?").get(k) as { v: string } | undefined;
    return r?.v ?? null;
  }

  setKv(k: string, v: string) {
    this.db.prepare("INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v").run(k, v);
  }

  getMap(): ReadingMap | null {
    const v = this.getKv("map");
    try {
      return v ? (JSON.parse(v) as ReadingMap) : null;
    } catch {
      return null;
    }
  }

  setMap(m: ReadingMap) {
    this.setKv("map", JSON.stringify(m));
  }
}
