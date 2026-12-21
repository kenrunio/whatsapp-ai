// Background reading, main-process side: injects the page script (src/preload/internals.ts) into
// WhatsApp Web's page and calls it. Arguments travel as JSON (data, never code); new messages, edits
// and deletions come back through the preload (CH.bgEvent) and are relayed only when they carry this
// run's nonce.

import { randomBytes } from "node:crypto";
import type { WebContents } from "electron";

import { internalsScript } from "../../preload/internals";
import type { BgEvent, Health, ReadingMap } from "../../shared/bg";

type Page = Pick<WebContents, "executeJavaScript">;

const isEvent = (e: any): e is BgEvent =>
  !!e && typeof e === "object" && ((e.kind === "msg" || e.kind === "edit") ? !!e.msg && typeof e.msg.id === "string" && typeof e.msg.chatId === "string" : e.kind === "revoke" && typeof e.chatId === "string" && typeof e.id === "string");

export class Reader {
  readonly nonce = randomBytes(12).toString("hex");
  healthy = false;
  lastHealth: Health | null = null;
  private map: ReadingMap | null = null;
  private listeners: ((e: BgEvent) => void)[] = [];

  constructor(
    private wc: () => Page | null,
    private timeoutMs = 30_000,
  ) {}

  private get name() {
    return `__waai_${this.nonce}`;
  }

  /** Put the page script in the page (again after a reload), or give it a new reading map. */
  async inject(map: ReadingMap): Promise<void> {
    this.map = map;
    const page = this.wc();
    if (!page) throw new Error("WhatsApp isn't open.");
    await page.executeJavaScript(internalsScript(this.nonce, map), true);
  }

  async call<T>(op: string, ...args: unknown[]): Promise<T> {
    const page = this.wc();
    if (!page) throw new Error("WhatsApp isn't open.");
    const name = JSON.stringify(this.name);
    const code = `(async () => { const w = window[${name}]; if (!w) throw new Error("not injected"); return w.call(${JSON.stringify(op)}, ...${JSON.stringify(args)}); })()`;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_, reject) => {
      // loading a chat's history page by page can take minutes
      const long = op === "messages" && !!(args[1] as { loadEarlier?: boolean } | undefined)?.loadEarlier;
      // asking the phone for older messages: the chat's whole local history is loaded first (a big chat: a
      // while), then the phone gets about 15 seconds. Cut off at 30 s, the page would carry on, ask the phone
      // all the same, and its answer would be thrown away
      const phone = op === "olderFromPhone";
      const ms = long ? Math.max(this.timeoutMs, 600_000) : phone ? Math.max(this.timeoutMs, 180_000) : this.timeoutMs;
      timer = setTimeout(() => reject(new Error(`WhatsApp didn't answer (${op}).`)), ms);
    });
    const run = async (): Promise<T> => {
      try {
        return (await page.executeJavaScript(code, true)) as T;
      } catch (e) {
        // the page reloaded: put the script back once
        if (/not injected/.test(String((e as Error)?.message ?? e)) && this.map) {
          await this.inject(this.map);
          return (await page.executeJavaScript(code, true)) as T;
        }
        throw e;
      }
    };
    try {
      return await Promise.race([run(), limit]);
    } finally {
      clearTimeout(timer);
    }
  }

  async health(): Promise<Health> {
    try {
      const h = await this.call<Health>("health");
      this.lastHealth = h;
      this.healthy = !!h?.ok;
      return h;
    } catch (e) {
      this.healthy = false;
      const h: Health = { ok: false, problems: [String((e as Error)?.message ?? e)], actions: {}, version: "" };
      this.lastHealth = h;
      return h;
    }
  }

  /** Wait until WhatsApp has loaded and reads well (or the time is up): the last health. */
  async ready(timeoutMs = 180_000, everyMs = 3000): Promise<Health> {
    const end = Date.now() + timeoutMs;
    for (;;) {
      const h = await this.health();
      if (h.ok || Date.now() + everyMs > end) return h;
      await new Promise((r) => setTimeout(r, everyMs));
    }
  }

  on(fn: (e: BgEvent) => void) {
    this.listeners.push(fn);
  }

  /** From the preload: {__waaiEvt: nonce, event}. */
  relay(data: unknown) {
    const d = data as { __waaiEvt?: unknown; event?: unknown };
    if (!d || d.__waaiEvt !== this.nonce || !isEvent(d.event)) return;
    for (const fn of this.listeners) {
      try {
        fn(d.event);
      } catch {
        // one listener's failure doesn't stop the others
      }
    }
  }
}
