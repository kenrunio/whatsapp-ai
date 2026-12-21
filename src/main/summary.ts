// AI summary: when a run starts. Each time of the day set in the summary settings makes a run
// pending; a random wait of 0–60 s past the time keeps two PCs from sending at the same moment.
// It reads in the background (src/main/summary-run.ts), so it doesn't wait for the PC to be idle and
// gives no warning; it still waits while an AI conversation runs and until background reading is up.
// Pure: index.ts feeds it the clock and ticks it every 5 s.

import type { SummarySettings } from "../shared/summary";

export interface ScheduleEnv {
  now(): number;
  conversationRunning(): boolean;
  /** background reading is up */
  pageReady(): boolean;
  rand(): number;
}

export type ScheduleAction = "none" | "start";

export const JITTER_MS = 60_000;

const startOfDay = (t: number) => new Date(new Date(t).setHours(0, 0, 0, 0)).getTime();

export class SummarySchedule {
  private lastChecked: number;
  private pending: { dueAt: number; notBefore: number } | null = null;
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
      this.pending = { dueAt, notBefore: dueAt + this.env.rand() * JITTER_MS };
    }
    const p = this.pending;
    if (!p || this.env.conversationRunning() || !this.env.pageReady()) return "none";
    return now >= p.notBefore ? this.start() : "none";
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
