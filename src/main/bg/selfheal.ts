// Self-healing: when the health check fails after a WhatsApp update, send a marker message into his
// own group, find it in WhatsApp Web's data, have the AI work out a new reading map from the shapes
// found, check the map reads the marker and known messages exactly, then use it. Reading only:
// actions are never discovered (sending falls back to the screen instead).
// Design: docs/superpowers/specs/2026-12-21-background-reading-design.md §6.

import { randomInt } from "node:crypto";

import type { Archive } from "../archive/db";
import { selfhealPrompt } from "../ai/selfheal";
import type { BgMsg, Discovery, Expected, Health, ReadingMap } from "../../shared/bg";
import type { Settings } from "../settings";
import { onlyMe } from "./groups";
import { loadMap, validMap } from "./map";

export interface HealReader {
  call<T>(op: string, ...args: unknown[]): Promise<T>;
  inject(map: ReadingMap): Promise<void>;
  health(): Promise<Health>;
}

export interface HealDeps {
  reader: HealReader;
  archive: () => Archive | null;
  /** the AI: the prompt → its JSON answer */
  ask: (prompt: string) => Promise<unknown>;
  /** where the marker goes: the assistant's group, else the summaries group */
  target: () => Promise<{ id: string; name: string } | null>;
  /** sending on screen, when the internal send broke */
  screenSend?: (chatName: string, text: string, chatId: string) => Promise<boolean>;
  notify: (msg: string) => void;
  saveMap: (m: ReadingMap) => void;
  code?: () => string;
  /** the wait for the marker to land */
  settleMs?: number;
}

export const MARKER = (code: string) => `🔧 Checking WhatsApp's format (automatic) · ${code}`;
export const NEEDS_UPDATE = "Background reading needs an update: WhatsApp changed and WhatsApp Edith couldn't work out the new format. Reading is paused until WhatsApp Edith is updated.";

const NAME = /^[A-Za-z0-9_$]{1,80}$/;
const FORBIDDEN = new Set(["__proto__", "constructor", "prototype"]);

/** Only plain property names: never code, calls or operators. */
export function safeMap(m: unknown): m is ReadingMap {
  if (!validMap(m)) return false;
  const paths = [m.where.msgs, m.where.chats, ...Object.values(m.msg), ...Object.values(m.chat)];
  return paths.every((p) => p.every((k) => NAME.test(k) && !FORBIDDEN.has(k)));
}

const letters = () => Array.from({ length: 5 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[randomInt(32)]).join("");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Where the marker may go: the assistant's group (when it is on), else the summaries group, each
 * only while he is its only member. Members and his ids don't go through the reading map. */
export async function healTarget(reader: HealReader, s: Settings): Promise<{ id: string; name: string } | null> {
  const list = [
    ...(s.assistant.enabled && s.assistant.groupId ? [{ id: s.assistant.groupId, name: s.assistant.name }] : []),
    ...(s.summary.groupId ? [{ id: s.summary.groupId, name: s.summary.groupName }] : []),
  ];
  for (const g of list) if (await onlyMe(reader, g.id).catch(() => false)) return g;
  return null;
}

export async function healReading(d: HealDeps): Promise<"healed" | "failed" | "skipped"> {
  const fail = (msg = NEEDS_UPDATE): "failed" => {
    d.notify(msg);
    return "failed";
  };
  // not a WhatsApp change: the page isn't WhatsApp's yet, or he isn't signed in
  const h = await d.reader.health().catch(() => null);
  if (h?.ok) return "healed";
  if (!h || h.problems.includes("require") || h.problems.includes("me")) return "skipped";
  // nothing that reads needs a group to check with (or none is his alone): Personal Settings says it
  const where = await d.target().catch(() => null);
  if (!where) return "skipped";
  const text = MARKER((d.code ?? letters)());
  const t = Date.now();

  // 1. the marker: WhatsApp's own send, else the screen
  let discovery: Discovery | null = null;
  const find = async () => {
    for (let i = 0; i < 10; i++) {
      const r = await d.reader.call<Discovery>("discover", text).catch(() => null);
      if (r?.found) return r;
      await sleep(d.settleMs ?? 500);
    }
    return null;
  };
  try {
    await d.reader.call("sendText", where.id, text);
  } catch {
    // it may have gone out all the same (finding it is what broke), or the send broke
  }
  discovery = await find();
  if (!discovery && d.screenSend && (await d.screenSend(where.name, text, where.id).catch(() => false))) discovery = await find();
  if (!discovery || !discovery.where) return fail();

  // 2. what the map must read: the marker, and messages the archive already knows
  const me = await d.reader.call<{ pn: string; lid: string }>("me").catch(() => ({ pn: "", lid: "" }));
  const archive = d.archive();
  // the last 30 days only: older ones (the history, the phone's) were let go from WhatsApp's memory
  const known = archive?.recentMessages(300, Date.now() - 30 * 86_400_000) ?? [];
  const expected: Expected = { marker: { chatId: where.id, text }, msgs: known.map((m) => ({ id: m.id, chatId: m.chatId, text: m.text, fromMe: m.fromMe })), chats: [{ id: where.id, name: where.name }] };
  const current = archive?.getMap() ?? loadMap();

  // 3. the AI's map, checked; one retry with what it read wrong
  let mismatches: string[] | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    let answer: unknown;
    try {
      answer = await d.ask(selfhealPrompt({ discovery, marker: { text, chatId: where.id, chatName: where.name, me: [me.pn, me.lid].filter(Boolean), t }, current, mismatches }));
    } catch {
      return fail();
    }
    const map = (answer as { map?: unknown })?.map;
    if (!safeMap(map)) {
      mismatches = ["the map wasn't a set of name paths for every field"];
      continue;
    }
    // where the collections are is what was found, never the AI's
    map.where = discovery.where;
    const v = await d.reader.call<{ ok: boolean; mismatches: string[] }>("validate", map, expected).catch((e) => ({ ok: false, mismatches: [String(e?.message ?? e)] }));
    if (!v.ok) {
      mismatches = v.mismatches;
      continue;
    }
    // 4. use it
    const m: ReadingMap = { ...map, where: discovery.where, madeFor: discovery.version || map.madeFor };
    await d.reader.inject(m);
    d.saveMap(m);
    archive?.setMap(m);
    archive?.setKv("healedAt", String(Date.now()));
    // 5. the marker goes, if deleting works
    try {
      const mine = (await d.reader.call<BgMsg[]>("messages", where.id, { max: 10 })).filter((x) => x.fromMe && x.text === text);
      for (const x of mine) await d.reader.call("revoke", where.id, x.id);
    } catch {
      // it stays (only he sees it)
    }
    const h = await d.reader.health();
    return h.ok ? "healed" : fail();
  }
  return fail();
}
