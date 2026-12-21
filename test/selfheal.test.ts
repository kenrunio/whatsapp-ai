// @vitest-environment jsdom
// Runs under Electron's Node (npm test): the SQLCipher add-on needs it.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 20_000 });

import { Archive } from "../src/main/archive/db";
import { Reader } from "../src/main/bg/reader";
import { healReading, healTarget, safeMap } from "../src/main/bg/selfheal";
import { defaultSettings, mergeSettings } from "../src/main/settings";
import { answer } from "../src/main/ai/fake";
import { DEFAULT_MAP, ReadingMap } from "../src/shared/bg";

const FAKE = readFileSync(path.join(__dirname, "..", "e2e", "fixture", "fake-wa.js"), "utf8");
const PERSON = "972501234567@c.us";
const GROUP = "120363777@g.us";

let fake: any;
let reader: Reader;
let dir: string;
let archive: Archive;
let saved: ReadingMap[];
let notes: string[];

/** the fake model, as the AI */
const fakeAi = async (prompt: string) => JSON.parse(answer(prompt, false, {}).text!);

beforeEach(async () => {
  for (const k of Object.keys(window)) if (k.startsWith("__waai_")) delete (window as any)[k];
  new Function(FAKE)();
  fake = (window as any).__fakeWa;
  fake.makeChat(PERSON, { name: "Dan Amir" });
  fake.makeChat(GROUP, { name: "Edith", participants: [fake.ME_LID] });
  const t = Math.floor(Date.now() / 1000);
  for (let i = 0; i < 5; i++) fake.addMsg(PERSON, { body: `message ${i}`, t: t - 100 + i, id: `false_${PERSON}_K${i}` });
  reader = new Reader(() => ({ executeJavaScript: async (code: string) => (0, eval)(code) }) as any);
  await reader.inject(DEFAULT_MAP);
  dir = mkdtempSync(path.join(os.tmpdir(), "waai-heal-"));
  archive = Archive.open(path.join(dir, "a.db"), Buffer.alloc(32, 4));
  // the archive knows those messages already
  for (const m of await reader.call<any[]>("messages", PERSON, { max: 10 })) archive.addMessage(m);
  saved = [];
  notes = [];
});
afterEach(() => {
  archive.close();
  rmSync(dir, { recursive: true, force: true });
});

const deps = (o: Partial<Parameters<typeof healReading>[0]> = {}) => ({
  reader,
  archive: () => archive,
  ask: fakeAi,
  target: async () => ({ id: GROUP, name: "Edith" }),
  notify: (m: string) => notes.push(m),
  saveMap: (m: ReadingMap) => saved.push(m),
  code: () => "7Q2K9",
  settleMs: 0,
  ...o,
});

describe("self-healing", () => {
  it("a renamed field: finds the marker, makes a map, checks it, and reads again", async () => {
    fake.renameField("body", "text2");
    expect((await reader.health()).ok).toBe(false);
    expect(await healReading(deps())).toBe("healed");
    expect(reader.healthy).toBe(true);
    expect(saved[0].msg.body).toEqual(["text2"]);
    expect(archive.getMap()?.msg.body).toEqual(["text2"]);
    const msgs = await reader.call<any[]>("messages", PERSON, { max: 10 });
    expect(msgs.at(-1).text).toBe("message 4");
    // the marker was sent, then deleted
    expect(fake.state.sent.map((s: any) => s.text)).toEqual(["🔧 Checking WhatsApp's format (automatic) · 7Q2K9"]);
    expect(fake.state.revoked.length).toBe(1);
    expect(notes).toEqual([]);
  });
  it("a map that reads the wrong value fails after one retry, with one notification", async () => {
    fake.renameField("body", "text2");
    const ask = vi.fn(async () => ({ map: { ...DEFAULT_MAP, msg: { ...DEFAULT_MAP.msg, body: ["notifyName"] } } }));
    expect(await healReading(deps({ ask }))).toBe("failed");
    expect(ask).toHaveBeenCalledTimes(2);
    expect((ask.mock.calls[1] as any)[0]).toContain("mismatches");
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatch(/needs an update/i);
    expect(saved).toEqual([]);
  });
  it("the send itself broke: the marker goes out on screen", async () => {
    fake.renameField("body", "text2");
    fake.breakSend();
    const screen = vi.fn(async (_name: string, text: string) => {
      fake.addMsg(GROUP, { body: text, fromMe: true, isNewMsg: true });
      return true;
    });
    expect(await healReading(deps({ screenSend: screen }))).toBe("healed");
    expect(screen).toHaveBeenCalledWith("Edith", "🔧 Checking WhatsApp's format (automatic) · 7Q2K9", GROUP);
  });
});

describe("review fixes", () => {
  it("the marker goes only into a group that is still his alone", async () => {
    const SUMS = "120363888@g.us";
    fake.makeChat(SUMS, { name: "Summaries", participants: [fake.ME_LID] });
    let st = mergeSettings(defaultSettings("C:/x"), { assistant: { enabled: true, name: "Edith", groupId: GROUP }, summary: { groupId: SUMS, groupName: "Summaries" } });
    expect(await healTarget(reader, st)).toEqual({ id: GROUP, name: "Edith" });
    fake.addMember(GROUP, "972501234567@c.us");
    expect(await healTarget(reader, st)).toEqual({ id: SUMS, name: "Summaries" });
    st = mergeSettings(st, { summary: { groupId: "" } });
    expect(await healTarget(reader, st)).toBeNull();
  });
  it("the assistant turned off: its group isn't used", async () => {
    const st = mergeSettings(defaultSettings("C:/x"), { assistant: { enabled: false, name: "Edith", groupId: GROUP } });
    expect(await healTarget(reader, st)).toBeNull();
  });
  it("logged out (no him on the page): no healing and no notification", async () => {
    fake.renameField("body", "text2");
    const ask = vi.fn();
    const r = { ...reader, call: (op: string, ...a: unknown[]) => (op === "me" ? Promise.resolve({ pn: "", lid: "" }) : reader.call(op, ...a)), health: async () => ({ ...(await reader.health()), ok: false, problems: ["me"] }), inject: reader.inject.bind(reader) };
    expect(await healReading(deps({ reader: r as any, ask }))).toBe("skipped");
    expect(ask).not.toHaveBeenCalled();
    expect(notes).toEqual([]);
    expect(fake.state.sent).toEqual([]);
  });
  it("no group to check with: skipped quietly (nothing uses background reading that needs one)", async () => {
    fake.renameField("body", "text2");
    expect(await healReading(deps({ target: async () => null }))).toBe("skipped");
    expect(notes).toEqual([]);
  });
  it("where the collections are comes from what was found, not from the AI", async () => {
    fake.renameField("body", "text2");
    const ask = async (prompt: string) => {
      const a: any = await fakeAi(prompt);
      a.map.where = { msgs: ["WAWebCollections", "Msg"], chats: ["WAWebCollections", "Contact"] };
      return a;
    };
    expect(await healReading(deps({ ask }))).toBe("healed");
    expect(saved[0].where.chats).toEqual(["WAWebCollections", "Chat"]);
  });
});

describe("only names, never code", () => {
  it("rejects anything but plain property names", () => {
    expect(safeMap(DEFAULT_MAP)).toBe(true);
    for (const bad of ["()", "a=>b", "x;y", "constructor", "__proto__", "a b", "toString()"])
      expect(safeMap({ ...DEFAULT_MAP, msg: { ...DEFAULT_MAP.msg, body: [bad] } }), bad).toBe(false);
    expect(safeMap({ ...DEFAULT_MAP, msg: { ...DEFAULT_MAP.msg, body: "body" } })).toBe(false);
    expect(safeMap({ ...DEFAULT_MAP, where: { msgs: ["WAWebCollections", "Msg()"], chats: ["WAWebCollections", "Chat"] } })).toBe(false);
  });
});
