// Filling the archive from background reading: live messages, edits and deletions as they come; a
// catch-up of what came while WhatsApp Edith was off (on start, each page load and after self-healing);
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
const PHONE_FLAG = "phone.v5.done";
const PHONE_STATE = "phone.v5.state";
const LAYER_MONTHS = 3;
/** no answer from three chats in a row: the phone is probably off or offline */
const PHONE_SILENT_CHATS = 3;
const PHONE_PAUSE_MS = 10 * 60_000;
/** At the end, with the phone answering otherwise: up to this many chats it never answers for (or 2% of the
 *  chats, if that is more) are left as they are and the pass is done. Kenny, 31 Dec 2026: 2 such chats of 538
 *  kept it from ever saying done. */
const PHONE_GIVE_UP_CHATS = 3;
/** between requests, so the phone isn't rushed */
const PHONE_GAP_MS = 1500;
/** WhatsApp's own limit for desktops (Dec 2026: 1,095 days) */

interface PhoneState {
  start: number;
  layer: number;
  done: string[];
  finished: string[];
  /** the phone has answered for some chat (so one it doesn't answer for isn't the phone being off) */
  heard?: boolean;
}

/** How far back each layer goes: the start of each quarter, going back from `start`, then WhatsApp's limit. */
/** How many quarters back he may choose: even numbers from 2 to 12 (3 years, WhatsApp's own limit). */
export const clampQuarters = (n: unknown) => Math.max(2, Math.min(12, Math.round(Number(n)) || 4));

/** The start of each quarter going back from `start`, as many as he chose. */
export function phoneLayers(start: number, quarters: number): number[] {
  const d = new Date(start);
  let y = d.getFullYear();
  let m = Math.floor(d.getMonth() / LAYER_MONTHS) * LAYER_MONTHS;
  const out: number[] = [];
  for (let i = clampQuarters(quarters); i > 0; i--) {
    out.push(new Date(y, m, 1).getTime());
    m -= LAYER_MONTHS;
    if (m < 0) {
      m += 12;
      y--;
    }
  }
  return out;
}

/** what the phone pass is waiting for: the phone (not answering; its own 10 minutes, Continue cuts it short)
 *  or WhatsApp (its brake after unanswered requests), until when */
export interface PhoneWait {
  why: "phone" | "whatsapp";
  until: number;
}

interface PhoneReply {
  /** WhatsApp's brake is on: nothing was asked */
  paused?: boolean;
  /** a dry run's findings */
  kind?: unknown;
  loaded?: number;
  inFlight?: boolean;
  until?: number;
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
  /** `left`: the pass ended with this many chats the phone didn't answer (asked again at the next start);
   *  0 while it runs */
  private phoneProg = { layer: 0, layers: 0, back: 0, done: 0, total: 0, left: 0, waiting: null as PhoneWait | null };
  private phoneRunning = false;
  /** the last chat's request, for the diary */
  private lastPhone: Record<string, unknown> = {};
  /** ends the wait under way (Continue, or the setting changed) */
  private wake: (() => void) | null = null;
  private sleep: (ms: number) => Promise<void>;

  constructor(
    private reader: SyncReader,
    private archive: () => Archive | null,
    private opts: {
      busy: () => boolean;
      sleep?: (ms: number) => Promise<void>;
      phoneOn?: () => boolean;
      /** how many quarters back the phone pass goes (his setting; 12 when not given) */
      quarters?: () => number;
      /** the phone pass's diary: what it did with each chat (counts and kinds only: no names, numbers or text) */
      log?: (entry: Record<string, unknown>) => void;
      /** diagnosis: every step but asking the phone; nothing about the pass is saved */
      dry?: boolean;
    },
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
    // a phone pass waiting (10 minutes for the phone, or for WhatsApp's brake) ends now, not when the wait does
    this.wake?.();
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = null;
  }

  /** Continue: ends the wait now (for the phone, or for WhatsApp's own pause, which is lifted first), or
   *  starts the pass if it isn't running. */
  async continuePhone(): Promise<boolean> {
    if (this.wake) {
      if (this.phoneProg.waiting?.why === "whatsapp") {
        try {
          const lifted = await this.reader.call<boolean>("phoneUnpause");
          this.opts.log?.({ continue: "whatsapp pause", lifted });
        } catch {
          // not lifted: the pass finds the pause still on and waits again
        }
      }
      this.wake?.();
      return true;
    }
    if (this.phoneRunning || !this.phoneOn()) return false;
    void this.phone().catch(() => {});
    return true;
  }

  /** The "get older messages from your phone" setting changed: stop (at the next step) or carry on. */
  phoneSettingChanged() {
    this.wake?.();
    if (this.phoneOn() && !this.phoneRunning) void this.phone().catch(() => {});
  }

  private quarters() {
    return clampQuarters(this.opts.quarters?.() ?? 12);
  }

  /** when the phone pass finished, how many quarters back it had gone, and how many chats the phone never
   *  answered for (left as they are) */
  private phoneDone(): { at: number; quarters: number; left: number } | null {
    try {
      const v = JSON.parse(this.archive()?.getKv(PHONE_FLAG) ?? "null");
      return v && Number(v.at) > 0 ? { at: Number(v.at), quarters: Number(v.quarters) || 0, left: Number(v.left) || 0 } : null;
    } catch {
      return null;
    }
  }

  private phoneOn() {
    return this.opts.phoneOn?.() ?? true;
  }

  private async waitFor(ms: number, why: PhoneWait["why"], until = Date.now() + ms) {
    this.phoneProg.waiting = { why, until };
    try {
      await Promise.race([this.sleep(ms), new Promise<void>((r) => (this.wake = r))]);
    } finally {
      this.wake = null;
      this.phoneProg.waiting = null;
    }
  }

  progress() {
    const failed = this.prog.total ? this.prog.failed : this.retryList().map((c) => c.name);
    // when the whole history was read (0 = not yet)
    const finishedAt = Number(this.archive()?.getKv(HISTORY_FLAG)) || 0;
    const was = this.phoneDone();
    const phoneAt = was && was.quarters >= this.quarters() ? was.at : 0;
    return { done: this.prog.done, total: this.prog.total, failed: [...failed], finishedAt, phone: { ...this.phoneProg, ...(phoneAt ? { left: was!.left } : {}), finishedAt: phoneAt } };
  }



  private phoneState(): PhoneState {
    if (this.opts.dry) return { start: Date.now(), layer: 0, done: [], finished: [] };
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
    const was = this.phoneDone();
    if (!a || !a.getKv(HISTORY_FLAG) || (was && was.quarters >= this.quarters() && !this.opts.dry) || !this.phoneOn() || this.phoneRunning) return;
    this.phoneRunning = true;
    try {
      await this.phonePass(a);
    } finally {
      this.phoneRunning = false;
      this.phoneProg.waiting = null;
    }
  }

  private async phonePass(a: Archive): Promise<void> {
    this.stopped = false;
    this.phoneProg.left = 0;
    // also when the archive was replaced meanwhile (deleted, or turned off and on): this pass is the old one's
    const quit = () => this.stopped || !this.phoneOn() || this.archive() !== a;
    const st = this.phoneState();
    // read afresh at each layer: he may choose more or fewer quarters while it runs
    const layersNow = () => phoneLayers(st.start, this.quarters());
    let layers = layersNow();
    const dry = !!this.opts.dry;
    const log = (e: Record<string, unknown>) => this.opts.log?.({ at: new Date().toISOString(), ...e });
    const save = () => !dry && this.archive() === a && a.setKv(PHONE_STATE, JSON.stringify(st));
    const counts = a.messageCounts();
    // WhatsApp's chat list can still be filling in (10 of 960 chats, 21 Dec 2026: 1.5.7 went through every
    // layer on those 10 and marked the whole pass finished). Not started on under half the chats kept: waits
    // for the list, and gives up for this start, with nothing saved, if it never comes
    const kept = a.chatCount();
    let all: BgChat[] = [];
    for (let i = 0; ; i++) {
      all = await this.chats();
      if (all.length >= kept * 0.5) break;
      if (i >= 60 || quit()) {
        log({ pass: "chat list short", chats: all.length, kept });
        return;
      }
      await this.sleep(5000);
    }
    all.sort((x, y) => (counts.get(y.id) ?? 0) - (counts.get(x.id) ?? 0));
    log({ pass: "start", dry, chats: all.length, layer: st.layer, layers: layers.length, doneInLayer: st.done.length, finished: st.finished.length });
    let unanswered = 0;
    let leftOut = 0;
    for (; st.layer < (layers = layersNow()).length; st.layer++, st.done = [], save()) {
      const back = layers[st.layer];
      const finished = new Set(st.finished);
      const pool = all.filter((c) => !finished.has(c.id));
      const done = new Set(st.done);
      // of the chats still in it: after a restart, the saved list also holds chats that finished earlier in this
      // layer and are no longer in the pool (shown as "chat 538 of 538 · 100%" with chats still to ask, 30 Dec 2026)
      let doneInPool = pool.filter((c) => done.has(c.id)).length;
      this.phoneProg = { layer: st.layer, layers: layers.length, back, done: doneInPool, total: pool.length, left: 0, waiting: null };
      const mark = (c: BgChat) => {
        done.add(c.id);
        st.done.push(c.id);
        save();
        this.phoneProg.done = ++doneInPool;
      };
      const queue = pool.filter((c) => !done.has(c.id));
      const silent: BgChat[] = [];
      // chats whose request failed (not the phone staying silent): always asked again
      const errored = new Set<string>();
      const retried = new Map<string, number>();
      const tally: Record<string, number> = {};
      log({ layer: st.layer, back: new Date(back).toISOString().slice(0, 10), pool: pool.length, queue: queue.length });
      for (let c = queue.shift(); c; c = queue.shift()) {
        if (quit()) return;
        const oldest = a.oldestT(c.id);
        if (oldest && oldest <= back) {
          tally.skipped = (tally.skipped ?? 0) + 1;
          mark(c);
          continue;
        }
        // nothing kept from it on this PC: the phone ignores a request for such a chat (seen 21 Dec 2026), and
        // each ignored one counts toward WhatsApp's brake. Not asked; it is looked at again in the next layer
        if (!oldest) {
          tally.empty = (tally.empty ?? 0) + 1;
          mark(c);
          continue;
        }
        const t0 = Date.now();
        const res = await this.phoneChat(a, c, back);
        const what = typeof res === "object" ? "paused" : res;
        tally[what] = (tally[what] ?? 0) + 1;
        log({ layer: st.layer, chat: all.indexOf(c) + 1, group: c.isGroup, kept: counts.get(c.id) ?? 0, oldest: oldest ? new Date(oldest).toISOString().slice(0, 10) : null, res: what, ms: Date.now() - t0, ...this.lastPhone });
        if (res === "off") return;
        if (this.lastPhone.error) errored.add(c.id);
        else errored.delete(c.id);
        if (Number(this.lastPhone.got) > 0 && !st.heard) st.heard = true;
        if (typeof res === "object") {
          // WhatsApp's brake: wait (looking every 2 minutes), then the same chat again
          log({ layer: st.layer, wait: "whatsapp", until: new Date(res.until).toISOString() });
          await this.waitFor(Math.max(60_000, Math.min(res.until - Date.now(), 2 * 60_000)), "whatsapp", res.until);
          queue.unshift(c);
          continue;
        }
        // remembered even when stopping now: a restart carries on after it
        if (res === "finished") st.finished.push(c.id);
        if (res !== "silent") {
          mark(c);
          unanswered = 0;
        }
        if (quit()) return;
        if (res === "silent") {
          silent.push(c);
          if (++unanswered >= PHONE_SILENT_CHATS) {
            unanswered = 0;
            log({ layer: st.layer, wait: "phone", minutes: PHONE_PAUSE_MS / 60_000 });
            if (!dry) await this.waitFor(PHONE_PAUSE_MS, "phone");
            if (quit()) return;
            const again = silent.splice(0).filter((x) => (retried.get(x.id) ?? 0) < 3);
            for (const x of again) retried.set(x.id, (retried.get(x.id) ?? 0) + 1);
            queue.unshift(...again);
          }
        }
      }
      log({ layer: st.layer, end: true, ...tally, silentLeft: silent.length });
      if (quit()) return;
      // in the last layer, chats the phone didn't answer are asked again at the next start
      if (silent.length && st.layer === layers.length - 1) {
        // a few chats the phone never answers for, while it answers for the others: left as they are, and done
        const few = silent.length <= Math.max(PHONE_GIVE_UP_CHATS, Math.floor(pool.length * 0.02));
        // (a list of finished chats kept by an earlier version also shows the phone has answered)
        if (few && (st.heard || st.finished.length > 0) && !silent.some((x) => errored.has(x.id))) {
          leftOut = silent.length;
          log({ layer: st.layer, leftOut });
        } else {
          // said, so the progress doesn't go on reading "going back…" with nothing running
          this.phoneProg.left = silent.length;
          return;
        }
      }
      if (dry) return;
    }
    if (quit()) return;
    log({ pass: "finished" });
    a.setKv(PHONE_FLAG, JSON.stringify({ at: Date.now(), quarters: st.layer, left: leftOut }));
  }

  /** One chat, back to `back`: "reached" it, "finished" (the phone has nothing older), "silent" (no answer, or
   *  it stopped answering), or "off" (WhatsApp has the feature off). */
  private async phoneChat(a: Archive, c: BgChat, back: number): Promise<"reached" | "finished" | "silent" | "off" | { until: number }> {
    let state: "reached" | "finished" | "partial" | "silent" | "off" = "silent";
    let paused: { until: number } | null = null;
    this.lastPhone = { rounds: 0, got: 0 };
    const quit = () => this.stopped || !this.phoneOn() || this.archive() !== a;
    for (let round = 0; round < 5000 && !quit(); round++) {
      while (this.opts.busy() && !quit()) await this.sleep(5000);
      if (quit()) break;
      let r: PhoneReply;
      try {
        // "below": how far back this PC's copy goes. Everything WhatsApp holds that is older comes back, also
        // what the phone sent too late for an earlier request (it would otherwise never be stored)
        r = await this.reader.call<PhoneReply>("olderFromPhone", c.id, this.opts.dry ? { dry: true } : { below: a.oldestT(c.id) });
      } catch (e) {
        // not "nothing older": asked again later (after the pause, in the next layer or at the next start)
        this.lastPhone.error = String((e as Error)?.message ?? e).slice(0, 120);
        break;
      }
      this.lastPhone.rounds = round + 1;
      this.lastPhone.got = Number(this.lastPhone.got) + r.msgs.length;
      Object.assign(this.lastPhone, { more: r.more, answered: r.answered, ...(r.kind !== undefined ? { kind: r.kind, loaded: r.loaded, inFlight: r.inFlight } : {}) });
      if (r.off) {
        state = "off";
        break;
      }
      if (r.paused) {
        paused = { until: r.until ?? Date.now() + 7_200_000 };
        break;
      }
      if (quit()) break;
      this.store(r.msgs);
      if (!r.more) {
        state = "finished";
        break;
      }
      // no answer: each one counts toward WhatsApp's brake, so the chat waits for the next round
      if (!r.answered) break;
      state = "partial";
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
    if (paused) return paused;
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
        // a disappearing-message chat, as the page saw it when the message came: a chat not listed here yet,
        // or one whose timer was turned on since the list was read
        if (e.ephemeral) return;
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

  /** What came while WhatsApp Edith was off or the reader was broken. */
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
  history(): Promise<void> {
    // asked again while it runs (WhatsApp Web reloaded): the same run, not a second one alongside
    this.historyRun ??= this.doHistory().finally(() => (this.historyRun = null));
    return this.historyRun;
  }

  private historyRun: Promise<void> | null = null;

  private async doHistory(): Promise<void> {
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
