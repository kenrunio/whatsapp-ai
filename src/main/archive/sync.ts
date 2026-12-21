// Filling the archive from background reading: live messages, edits and deletions as they come; a
// catch-up of what came while WhatsApp AI was off (on start, each page load and after self-healing);
// and once, the history WhatsApp Web on this PC holds — two chats at a time, pausing while WhatsApp
// AI is busy with something else. Channels and Status are not kept.

import type { BgChat, BgEvent, BgMsg } from "../../shared/bg";
import type { Archive } from "./db";

export interface SyncReader {
  call<T>(op: string, ...args: unknown[]): Promise<T>;
  on(fn: (e: BgEvent) => void): void;
  /** false while reading is broken (a WhatsApp change, before self-healing) */
  healthy: boolean;
}

/** when the history was read. "v2" (1.3.6): older messages didn't load before (WhatsApp changed how
 *  they're asked for). "v3" (1.3.8): it could take WhatsApp's chat list while it was still filling in at
 *  startup and stop after the first chats. Each time, a history marked read before is read once more. */
const HISTORY_FLAG = "history.v3.done";
/** chats whose history load failed: [{id, name}], retried at the next start */
const HISTORY_RETRY = "history.v3.retry";
/** the chat list is taken as complete once it has shown nothing new this many times, this far apart */
const SETTLED_LOOKS = 2;
const LOOK_EVERY_MS = 5000;
const notKept = (id: string) => id.endsWith("@newsletter") || id.endsWith("@broadcast");

export class ArchiveSync {
  private running = false;
  private stopped = false;
  private subscribed = false;
  private known = new Set<string>();
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private catching: Promise<void> | null = null;
  private prog = { done: 0, total: 0, failed: [] as string[] };
  private sleep: (ms: number) => Promise<void>;

  constructor(
    private reader: SyncReader,
    private archive: () => Archive | null,
    private opts: { busy: () => boolean; sleep?: (ms: number) => Promise<void> },
  ) {
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  start() {
    this.running = true;
    this.stopped = false;
    if (this.subscribed) return;
    this.subscribed = true;
    this.reader.on((e) => {
      if (this.running) this.live(e);
    });
  }

  stop() {
    this.running = false;
    this.stopped = true;
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = null;
  }

  progress() {
    const failed = this.prog.total ? this.prog.failed : this.retryList().map((c) => c.name);
    // when the whole history was read (0 = not yet)
    const finishedAt = Number(this.archive()?.getKv(HISTORY_FLAG)) || 0;
    return { done: this.prog.done, total: this.prog.total, failed: [...failed], finishedAt };
  }

  private retryList(): { id: string; name: string }[] {
    try {
      const v = JSON.parse(this.archive()?.getKv(HISTORY_RETRY) ?? "[]");
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }

  private live(e: BgEvent) {
    const a = this.archive();
    // with reading broken, a message would be stored wrong (empty text); catch-up fetches it after healing
    if (!a || this.reader.healthy === false) return;
    try {
      if (e.kind === "msg") {
        if (e.msg.chatId.endsWith("@newsletter") || e.msg.chatId.endsWith("@broadcast")) return;
        if (!this.known.has(e.msg.chatId)) this.refreshChatsSoon();
        a.addMessage(e.msg);
      } else if (e.kind === "edit") a.edit(e.msg);
      else a.revoke(e.chatId, e.id);
    } catch {
      // a write that failed is caught up on later
    }
  }

  /** A message from a chat not seen yet: fetch the chat list for its name. */
  private refreshChatsSoon() {
    if (this.refreshTimer) return;
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      void this.chats().catch(() => undefined);
    }, 2000);
  }

  /** The chats to read; disappearing-message chats are recorded as such (so nothing of theirs is
   *  stored, live either) and left out. */
  private async chats(): Promise<BgChat[]> {
    const list = (await this.reader.call<BgChat[]>("chats")).filter((c) => !notKept(c.id));
    const a = this.archive();
    for (const c of list) {
      a?.upsertChat(c);
      this.known.add(c.id);
    }
    return list.filter((c) => !c.ephemeral);
  }

  private store(list: BgMsg[]) {
    const a = this.archive();
    if (!a) return;
    for (const m of list) a.addMessage(m);
  }

  /** What came while WhatsApp AI was off or the reader was broken. */
  catchUp(): Promise<void> {
    this.catching ??= this.doCatchUp().finally(() => (this.catching = null));
    return this.catching;
  }

  private async doCatchUp() {
    if (!this.archive()) return;
    for (const c of await this.chats()) {
      if (this.stopped) return;
      const a = this.archive();
      if (!a) return;
      const newest = a.newestT(c.id);
      if (c.t <= newest) continue;
      try {
        this.store(await this.reader.call<BgMsg[]>("messages", c.id, { sinceMs: newest, loadEarlier: true, max: 2000 }));
      } catch {
        // tried again next time
      }
    }
  }

  /** Once: everything WhatsApp Web on this PC holds; chats that failed are retried at each start. */
  async history(): Promise<void> {
    const a = this.archive();
    if (!a) return;
    const retry = this.retryList();
    if (a.getKv(HISTORY_FLAG) && !retry.length) return;
    this.stopped = false;
    const retrying = !!a.getKv(HISTORY_FLAG);
    const wanted = (all: BgChat[]) => (retrying ? all.filter((c) => retry.some((x) => x.id === c.id)) : all);
    const list = wanted(await this.chats());
    const failed: { id: string; name: string }[] = [];
    this.prog = { done: 0, total: list.length, failed: [] };
    const queue = [...list];
    const seen = new Set(list.map((c) => c.id));
    const worker = async () => {
      for (let c = queue.shift(); c && !this.stopped; c = queue.shift()) {
        while (this.opts.busy() && !this.stopped) await this.sleep(5000);
        if (this.stopped) return;
        let ok = false;
        for (let attempt = 0; attempt < 3 && !ok && !this.stopped; attempt++) {
          try {
            this.store(await this.reader.call<BgMsg[]>("messages", c.id, { sinceMs: 0, loadEarlier: true, max: 20_000 }));
            ok = true;
          } catch {
            if (attempt < 2) await this.sleep(3000);
          }
        }
        if (!ok && !this.stopped) {
          this.prog.failed.push(c.name);
          failed.push({ id: c.id, name: c.name });
        }
        this.prog.done++;
        await this.sleep(1000);
      }
    };
    await Promise.all([worker(), worker()]);
    // WhatsApp's chat list fills in over the first seconds (or minutes) after it starts: read the chats
    // that came into it meanwhile, until it has shown nothing new a few times
    for (let quiet = 0; quiet < SETTLED_LOOKS && !this.stopped; ) {
      await this.sleep(LOOK_EVERY_MS);
      let more: BgChat[] = [];
      try {
        more = wanted(await this.chats()).filter((c) => !seen.has(c.id));
      } catch {
        // looked at again next time round
      }
      if (!more.length) {
        quiet++;
        continue;
      }
      quiet = 0;
      for (const c of more) seen.add(c.id);
      this.prog.total += more.length;
      queue.push(...more);
      await Promise.all([worker(), worker()]);
    }
    if (this.stopped) return;
    this.archive()?.setKv(HISTORY_RETRY, JSON.stringify(failed));
    this.archive()?.setKv(HISTORY_FLAG, String(Date.now()));
  }
}
