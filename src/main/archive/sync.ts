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
/** older messages from his phone, after the history, in layers of three months: when all were done, and
 *  where it is (its start, the layer, the chats done in it, the chats the phone has nothing older for).
 *  v3 (1.5.2) starts afresh: 1.5.0 and 1.5.1 took WhatsApp's "fetched, more remain" (4) and failed requests
 *  for "nothing older", so their lists of finished chats are wrong. */
const PHONE_FLAG = "phone.v3.done";
const PHONE_STATE = "phone.v3.state";
const LAYER_MONTHS = 3;
/** no answer from three chats in a row: the phone is probably off or offline */
const PHONE_SILENT_CHATS = 3;
const PHONE_PAUSE_MS = 10 * 60_000;
/** between requests, so the phone isn't rushed */
const PHONE_GAP_MS = 1500;
/** WhatsApp's own limit for desktops (Dec 2026: 1,095 days) */
const PHONE_LIMIT_MS = 3 * 365 * 86_400_000;

interface PhoneState {
  start: number;
  layer: number;
  done: string[];
  finished: string[];
}

/** How far back each layer goes: the start of each quarter, going back from `start`, then WhatsApp's limit. */
export function phoneLayers(start: number): number[] {
  const limit = start - PHONE_LIMIT_MS;
  const d = new Date(start);
  let y = d.getFullYear();
  let m = Math.floor(d.getMonth() / LAYER_MONTHS) * LAYER_MONTHS;
  const out: number[] = [];
  for (let t = new Date(y, m, 1).getTime(); t > limit; t = new Date(y, m, 1).getTime()) {
    out.push(t);
    m -= LAYER_MONTHS;
    if (m < 0) {
      m += 12;
      y--;
    }
  }
  out.push(limit);
  return out;
}

interface PhoneReply {
  /** WhatsApp isn't sure the phone has more (not in the history): asked once */
  sure?: boolean;
  off: boolean;
  more: boolean;
  answered: boolean;
  msgs: BgMsg[];
}

const notKept = (id: string) => id.endsWith("@newsletter") || id.endsWith("@broadcast");

export class ArchiveSync {
  private running = false;
  private stopped = false;
  private subscribed = false;
  private known = new Set<string>();
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private catching: Promise<void> | null = null;
  private prog = { done: 0, total: 0, failed: [] as string[] };
  /** the phone answered the last request it was sure about (so a "maybe" chat it ignores has none) */
  private phoneAnswering = false;
  private phoneProg = { layer: 0, layers: 0, back: 0, done: 0, total: 0 };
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
    const phoneAt = Number(this.archive()?.getKv(PHONE_FLAG)) || 0;
    return { done: this.prog.done, total: this.prog.total, failed: [...failed], finishedAt, phone: { ...this.phoneProg, finishedAt: phoneAt } };
  }



  private phoneState(): PhoneState {
    const a = this.archive();
    try {
      const v = JSON.parse(a?.getKv(PHONE_STATE) ?? "null");
      if (v && typeof v.start === "number" && Array.isArray(v.done) && Array.isArray(v.finished)) return v;
    } catch {
      // started afresh
    }
    return { start: Date.now(), layer: 0, done: [], finished: [] };
  }

  /** After the history: older messages from his phone, going back three months at a time across all chats
   *  (busiest first in each layer), down to WhatsApp's 3-year limit; one request at a time. A chat already
   *  past a layer's date is skipped; one the phone has nothing older for drops out. Where it is is kept, so a
   *  restart carries on; a chat the phone didn't answer is asked again in the next layer (or the next start). */
  async phone(): Promise<void> {
    const a = this.archive();
    if (!a || !a.getKv(HISTORY_FLAG) || a.getKv(PHONE_FLAG)) return;
    this.stopped = false;
    const st = this.phoneState();
    const layers = phoneLayers(st.start);
    const save = () => this.archive()?.setKv(PHONE_STATE, JSON.stringify(st));
    const counts = a.messageCounts();
    const all = (await this.chats()).sort((x, y) => (counts.get(y.id) ?? 0) - (counts.get(x.id) ?? 0));
    let unanswered = 0;
    for (; st.layer < layers.length; st.layer++, st.done = [], save()) {
      const back = layers[st.layer];
      const finished = new Set(st.finished);
      const pool = all.filter((c) => !finished.has(c.id));
      const done = new Set(st.done);
      this.phoneProg = { layer: st.layer, layers: layers.length, back, done: done.size, total: pool.length };
      const mark = (c: BgChat) => {
        done.add(c.id);
        st.done.push(c.id);
        save();
        this.phoneProg.done = done.size;
      };
      const queue = pool.filter((c) => !done.has(c.id));
      const silent: BgChat[] = [];
      const retried = new Map<string, number>();
      for (let c = queue.shift(); c; c = queue.shift()) {
        if (this.stopped) return;
        const oldest = this.archive()?.oldestT(c.id) ?? 0;
        if (oldest && oldest <= back) {
          mark(c);
          continue;
        }
        const res = await this.phoneChat(c, back);
        if (res === "off") return;
        // remembered even when stopping now: a restart carries on after it
        if (res === "finished") st.finished.push(c.id);
        if (res !== "silent") {
          mark(c);
          unanswered = 0;
        }
        if (this.stopped) return;
        if (res === "silent") {
          silent.push(c);
          if (++unanswered >= PHONE_SILENT_CHATS) {
            unanswered = 0;
            await this.sleep(PHONE_PAUSE_MS);
            const again = silent.splice(0).filter((x) => (retried.get(x.id) ?? 0) < 3);
            for (const x of again) retried.set(x.id, (retried.get(x.id) ?? 0) + 1);
            queue.unshift(...again);
          }
        }
      }
      if (this.stopped) return;
      // in the last layer, chats the phone didn't answer are asked again at the next start
      if (silent.length && st.layer === layers.length - 1) return;
    }
    this.archive()?.setKv(PHONE_FLAG, String(Date.now()));
  }

  /** One chat, back to `back`: "reached" it, "finished" (the phone has nothing older), "silent" (no answer, or
   *  it stopped answering), or "off" (WhatsApp has the feature off). */
  private async phoneChat(c: BgChat, back: number): Promise<"reached" | "finished" | "silent" | "off"> {
    let state: "reached" | "finished" | "partial" | "silent" | "off" = "silent";
    let noAnswer = 0;
    for (let round = 0; round < 5000 && !this.stopped; round++) {
      while (this.opts.busy() && !this.stopped) await this.sleep(5000);
      if (this.stopped) break;
      let r: PhoneReply;
      try {
        r = await this.reader.call<PhoneReply>("olderFromPhone", c.id, {});
      } catch {
        // not "nothing older": asked again later (after the pause, in the next layer or at the next start)
        break;
      }
      if (r.off) {
        state = "off";
        break;
      }
      this.store(r.msgs);
      if (!r.more) {
        state = "finished";
        break;
      }
      if (!r.answered) {
        // WhatsApp wasn't sure the phone has any: no answer while the phone answers others means none
        if (r.sure === false) {
          if (this.phoneAnswering) state = "finished";
          break;
        }
        if (++noAnswer >= 2) {
          this.phoneAnswering = false;
          break;
        }
        continue;
      }
      state = "partial";
      noAnswer = 0;
      this.phoneAnswering = true;
      if (r.msgs.some((m) => m.t <= back)) {
        state = "reached";
        break;
      }
      await this.sleep(PHONE_GAP_MS);
    }
    try {
      await this.reader.call("letGo", c.id);
    } catch {
      // its messages go when WhatsApp restarts
    }
    return state === "partial" ? "silent" : state;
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
