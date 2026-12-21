// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Reader } from "../src/main/bg/reader";
import { BgEvent, DEFAULT_MAP } from "../src/shared/bg";

const FAKE = readFileSync(path.join(__dirname, "..", "e2e", "fixture", "fake-wa.js"), "utf8");
const PERSON = "972501234567@c.us";

// a WebContents that runs code in this (jsdom) window, as executeJavaScript does in the page
const page = () => ({ executeJavaScript: vi.fn(async (code: string) => (0, eval)(code)) });
let wc: ReturnType<typeof page>;
let fake: any;

beforeEach(() => {
  for (const k of Object.keys(window)) if (k.startsWith("__waai_")) delete (window as any)[k];
  new Function(FAKE)();
  fake = (window as any).__fakeWa;
  fake.makeChat(PERSON, { name: "Dan Amir" });
  fake.addMsg(PERSON, { body: "hello" });
  wc = page();
});

describe("Reader", () => {
  it("injects the page script and calls it", async () => {
    const r = new Reader(() => wc as any);
    await r.inject(DEFAULT_MAP);
    const chats = await r.call<{ id: string }[]>("chats");
    expect(chats.map((c) => c.id)).toEqual([PERSON]);
    expect((await r.health()).ok).toBe(true);
    expect(r.healthy).toBe(true);
  });
  it("passes arguments as data, never as code", async () => {
    const r = new Reader(() => wc as any);
    await r.inject(DEFAULT_MAP);
    await expect(r.call("messages", '"); alert(1); ("', {})).rejects.toThrow(/No such chat/);
  });
  it("relays only events with its own nonce", async () => {
    const r = new Reader(() => wc as any);
    await r.inject(DEFAULT_MAP);
    const got: BgEvent[] = [];
    r.on((e) => got.push(e));
    const ev: BgEvent = { kind: "revoke", chatId: PERSON, id: "x" };
    r.relay({ __waaiEvt: "wrong", event: ev });
    r.relay({ __waaiEvt: r.nonce, event: ev });
    r.relay({ __waaiEvt: r.nonce, event: { kind: "nonsense" } });
    expect(got).toEqual([ev]);
  });
  it("no page: a clear error", async () => {
    const r = new Reader(() => null);
    await expect(r.call("chats")).rejects.toThrow(/WhatsApp isn't open/);
  });
  it("gives up after its time limit", async () => {
    const r = new Reader(() => ({ executeJavaScript: () => new Promise(() => {}) }) as any, 50);
    await expect(r.call("chats")).rejects.toThrow(/didn't answer/);
  });
  it("asking the phone for older messages gets a long limit (loading a big chat, then waiting for the phone)", async () => {
    const r = new Reader(() => ({ executeJavaScript: () => new Promise((res) => setTimeout(() => res("late"), 150)) }) as any, 50);
    await expect(r.call("olderFromPhone", "x", {})).resolves.toBe("late");
  });
  it("health marks it unhealthy when WhatsApp changed", async () => {
    const r = new Reader(() => wc as any);
    await r.inject(DEFAULT_MAP);
    fake.renameField("body", "text2");
    const h = await r.health();
    expect(h.ok).toBe(false);
    expect(r.healthy).toBe(false);
  });
  it("waits for WhatsApp to load, then reports healthy", async () => {
    const r = new Reader(() => wc as any);
    const realRequire = (window as any).require;
    (window as any).require = undefined;
    await r.inject(DEFAULT_MAP);
    setTimeout(() => ((window as any).require = realRequire), 30);
    const h = await r.ready(2000, 10);
    expect(h.ok).toBe(true);
  });
  it("…or gives up and returns the last health", async () => {
    const r = new Reader(() => wc as any);
    await r.inject(DEFAULT_MAP);
    fake.renameField("body", "text2");
    const h = await r.ready(60, 10);
    expect(h.ok).toBe(false);
  });
});
