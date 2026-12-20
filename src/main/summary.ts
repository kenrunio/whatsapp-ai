// AI summary: when a run starts. Each time of the day set in the summary settings makes a run
// pending; a random wait of 0–60 s past the time keeps two PCs from sending at the same moment.
// A pending run starts once the PC has been idle 2 minutes, or at once when the WhatsApp AI window
// isn't the one in front (he isn't using WhatsApp here, so switching chats can't get in his way).
// Still pending after 10 minutes, it warns for 10 s ("Not now" skips it until the next time) and
// starts. Never while an AI conversation runs or before the WhatsApp page is up. Pure: index.ts
// feeds it the clock, the idle time and the window, and ticks it every 5 s.

import type { SummarySettings } from "../shared/summary";

export interface ScheduleEnv {
  now(): number;
  idleSec(): number;
  /** the WhatsApp AI window is shown and in front */
  focused(): boolean;
  conversationRunning(): boolean;
  /** the WhatsApp page is loaded and shows the chat list */
  pageReady(): boolean;
  rand(): number;
}

export type ScheduleAction = "none" | "warn" | "start";

export const IDLE_SEC = 120;
export const FORCE_MS = 10 * 60_000;
export const WARN_MS = 10_000;
export const JITTER_MS = 60_000;

const startOfDay = (t: number) => new Date(new Date(t).setHours(0, 0, 0, 0)).getTime();

export class SummarySchedule {
  private lastChecked: number;
  private pending: { dueAt: number; notBefore: number; warnedAt: number | null } | null = null;
  private isRunning = false;

  constructor(
    private env: ScheduleEnv,
    private settings: () => SummarySettings,
  ) {
    // a time that passed today while the app was closed is caught once; earlier days are not
    this.lastChecked = Math.max(startOfDay(env.now()), settings().lastRun?.at ?? 0);
  }

  get running(): boolean {
    return this.isRunning;
  }

  tick(): ScheduleAction {
    const s = this.settings();
    const now = this.env.now();
    const from = Math.max(this.lastChecked, startOfDay(now), s.lastRun?.at ?? 0);
    this.lastChecked = now;
    if (!s.enabled) {
      this.pending = null;
      return "none";
    }
    if (this.isRunning) return "none";
    const day = startOfDay(now);
    const due = s.times.map((t) => new Date(day).setHours(0, t, 0, 0)).filter((t) => t > from && t <= now);
    if (due.length && !this.pending) {
      const dueAt = Math.max(...due);
      this.pending = { dueAt, notBefore: dueAt + this.env.rand() * JITTER_MS, warnedAt: null };
    }
    const p = this.pending;
    if (!p || this.env.conversationRunning() || !this.env.pageReady()) return "none";
    if (p.warnedAt !== null) return now - p.warnedAt >= WARN_MS ? this.start() : "none";
    if (now >= p.notBefore && (this.env.idleSec() >= IDLE_SEC || !this.env.focused())) return this.start();
    if (now - p.dueAt >= FORCE_MS) {
      p.warnedAt = now;
      return "warn";
    }
    return "none";
  }

  private start(): ScheduleAction {
    this.pending = null;
    this.isRunning = true;
    return "start";
  }

  /** Save turned it on: nothing before now is due. */
  enabledNow(): void {
    this.lastChecked = this.env.now();
    this.pending = null;
  }

  /** Not now, on the warning: skipped until the next time. */
  skip(): void {
    this.pending = null;
  }

  /** The run ended, whatever the outcome. */
  finished(): void {
    this.isRunning = false;
  }

  /** Summarize now: false while a run is going. */
  manual(): boolean {
    if (this.isRunning) return false;
    this.pending = null;
    this.isRunning = true;
    return true;
  }
}
