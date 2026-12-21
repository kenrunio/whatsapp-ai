// The reading map in use: the built-in one, or the one self-healing made after a WhatsApp update
// (kept in reading-map.json in the user data folder).

import { app } from "electron";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

import { CHAT_FIELDS, DEFAULT_MAP, MSG_FIELDS, type ReadingMap } from "../../shared/bg";

const file = () => path.join(app.getPath("userData"), "reading-map.json");

const isPath = (p: unknown): p is string[] => Array.isArray(p) && p.length > 0 && p.length <= 6 && p.every((k) => typeof k === "string" && k.length > 0 && k.length <= 80 && k !== "__proto__" && k !== "constructor" && k !== "prototype");

/** A map from outside (a file, the AI) is only used if every field is a short path of names. */
export function validMap(m: unknown): m is ReadingMap {
  const x = m as ReadingMap;
  if (!x || typeof x !== "object" || !x.msg || !x.chat || !x.where) return false;
  if (!isPath(x.where.msgs) || x.where.msgs.length !== 2 || !isPath(x.where.chats) || x.where.chats.length !== 2) return false;
  return MSG_FIELDS.every((f) => isPath(x.msg[f])) && CHAT_FIELDS.every((f) => isPath(x.chat[f]));
}

export function loadMap(): ReadingMap {
  try {
    const m = JSON.parse(readFileSync(file(), "utf8"));
    if (validMap(m)) return m;
  } catch {
    // none yet
  }
  return DEFAULT_MAP;
}

export function saveMap(m: ReadingMap) {
  if (!validMap(m)) throw new Error("Not a valid reading map.");
  const f = file();
  writeFileSync(`${f}.tmp`, JSON.stringify(m, null, 2));
  renameSync(`${f}.tmp`, f);
}
