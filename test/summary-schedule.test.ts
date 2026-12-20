import { describe, expect, it } from "vitest";

import { FORCE_MS, ScheduleEnv, SummarySchedule, WARN_MS } from "../src/main/summary";
import { SUMMARY_DEFAULTS, SummarySettings } from "../src/shared/summary";

const at = (d: number, h: number, m: number, s = 0) => new Date(2026, 11, d, h, m, s).getTime();

function setup(start: number, o: Partial<SummarySettings> = {}) {
  const st = { now: start, idle: 0, focused: true, conv: false, ready: true, rand: 0.5 };
  const env: ScheduleEnv = {
    now: () => st.now,
    idleSec: () => st.idle,
    focused: () => st.focused,
    conversationRunning: () => st.conv,
    pageReady: () => st.ready,
    rand: () => st.rand,
  };
  const settings: SummarySettings = { ...SUMMARY_DEFAULTS, enabled: true, times: [780], ...o };
  const s = new SummarySchedule(env, () => settings);
  /** move the clock to `t`, ticking every 5 s on the way; the actions seen */
  const run = (t: number) => {
    const seen: string[] = [];
    while (st.now < t) {
      st.now = Math.min(st.now + 5000, t);
      const a = s.tick();
      if (a !== "none") seen.push(`${a}@${new Date(st.now).toTimeString().slice(0, 8)}`);
    }
    return seen;
  };
  return { st, s, settings, run };
}

describe("AI summary schedule", () => {
  it("starts after the random wait once the PC is idle", () => {
    const { st, run } = setup(at(20, 12, 59));
    st.idle = 600;
    // rand 0.5 → 30 s past 13:00
    expect(run(at(20, 13, 2))).toEqual(["start@13:00:30"]);
  });

  it("starts at once when the window isn't focused", () => {
    const { st, run } = setup(at(20, 12, 59));
    st.focused = false;
    st.rand = 0;
    expect(run(at(20, 13, 1))).toEqual(["start@13:00:00"]);
  });

  it("waits while an AI conversation runs, and while the page isn't ready", () => {
    const { st, run } = setup(at(20, 12, 59));
    st.idle = 600;
    st.conv = true;
    expect(run(at(20, 13, 30))).toEqual([]);
    st.conv = false;
    st.ready = false;
    expect(run(at(20, 13, 31))).toEqual([]);
    st.ready = true;
    expect(run(at(20, 13, 32))).toEqual(["start@13:31:05"]);
  });

  it("warns after 10 minutes of use, then starts 10 s later", () => {
    const { run } = setup(at(20, 12, 59));
    expect(run(at(20, 13, 11))).toEqual(["warn@13:10:00", "start@13:10:10"]);
    expect(FORCE_MS).toBe(600_000);
    expect(WARN_MS).toBe(10_000);
  });

  it("skips the run until the next time when he says Not now", () => {
    const { s, run } = setup(at(20, 12, 59), { times: [780, 1080] });
    expect(run(at(20, 13, 10))).toEqual(["warn@13:10:00"]);
    s.skip();
    expect(run(at(20, 17, 59))).toEqual([]);
    expect(run(at(20, 18, 11))).toEqual(["warn@18:10:00", "start@18:10:10"]);
  });

  it("makes one run of two times that came while he was busy", () => {
    const { st, run } = setup(at(20, 7, 59), { times: [480, 485] });
    st.conv = true;
    expect(run(at(20, 8, 30))).toEqual([]);
    st.conv = false;
    st.idle = 600;
    expect(run(at(20, 9, 0))).toEqual(["start@08:30:05"]);
  });

  it("catches up once on a time missed while the app was closed today, not on earlier days", () => {
    const today = setup(at(20, 10, 0), { times: [480], lastRun: { at: at(19, 8, 1), chats: 2 } });
    today.st.idle = 600;
    expect(today.run(at(20, 10, 1))).toEqual(["start@10:00:05"]);
    const earlier = setup(at(20, 7, 0), { times: [1080], lastRun: { at: at(17, 18, 1), chats: 2 } });
    earlier.st.idle = 600;
    expect(earlier.run(at(20, 17, 59))).toEqual([]);
  });

  it("doesn't fire the morning's times when turned on in the afternoon", () => {
    const { st, s, settings, run } = setup(at(20, 15, 0), { enabled: false, times: [480, 780, 1080] });
    st.idle = 600;
    expect(run(at(20, 15, 1))).toEqual([]);
    settings.enabled = true;
    s.enabledNow();
    expect(run(at(20, 17, 59))).toEqual([]);
    expect(run(at(20, 18, 1))).toEqual(["start@18:00:30"]);
  });

  it("has nothing due while a run is going", () => {
    const { st, s, run } = setup(at(20, 12, 59), { times: [780, 785] });
    st.idle = 600;
    expect(run(at(20, 13, 1))).toEqual(["start@13:00:30"]);
    expect(s.running).toBe(true);
    expect(run(at(20, 13, 10))).toEqual([]);
    s.finished();
    expect(run(at(20, 13, 20))).toEqual([]);
  });

  it("does nothing while turned off", () => {
    const { st, run } = setup(at(20, 12, 59), { enabled: false });
    st.idle = 600;
    expect(run(at(20, 13, 30))).toEqual([]);
  });

  it("refuses Summarize now while a run is going", () => {
    const { s } = setup(at(20, 12, 0));
    expect(s.manual()).toBe(true);
    expect(s.manual()).toBe(false);
    s.finished();
    expect(s.manual()).toBe(true);
  });
});
