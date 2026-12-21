// The sleep warning in Personal Settings: the assistant only answers while the PC is awake, and the
// app never changes the sleep setting — it only reads Windows' power plan ("Sleep after", on mains
// and on battery) and says so when either isn't Never.

import { execFile } from "node:child_process";

/** Seconds (0 = never), from `powercfg /q SCHEME_CURRENT SUB_SLEEP STANDBYIDLE`; null if unreadable. */
export function parseSleep(out: string): { ac: number; dc: number } | null {
  const ac = /AC Power Setting Index:\s*0x([0-9a-f]+)/i.exec(out);
  const dc = /DC Power Setting Index:\s*0x([0-9a-f]+)/i.exec(out);
  if (ac && dc) return { ac: parseInt(ac[1], 16), dc: parseInt(dc[1], 16) };
  // another language: the AC and DC values are the last two on the page
  const all = [...out.matchAll(/:\s*0x([0-9a-f]+)\s*$/gim)].map((m) => parseInt(m[1], 16));
  if (all.length < 5) return null;
  return { ac: all[all.length - 2], dc: all[all.length - 1] };
}

const span = (s: number) => {
  const m = Math.round(s / 60);
  if (m % 60 === 0 && m >= 60) return m === 60 ? "1 hour" : `${m / 60} hours`;
  return m === 1 ? "1 minute" : `${m} minutes`;
};
const bare = (s: number) => span(s).replace(/ (minutes?|hours?)$/, "");

export function sleepWarning(s: { ac: number; dc: number } | null): string | null {
  if (!s || (!s.ac && !s.dc)) return null;
  const tail = " The assistant only answers while it is awake.";
  if (!s.ac) return `This PC goes to sleep after ${span(s.dc)} on battery.${tail}`;
  if (s.ac === s.dc) return `This PC goes to sleep after ${span(s.ac)}.${tail}`;
  const battery = !s.dc ? "never on battery" : span(s.dc).endsWith(span(s.ac).split(" ")[1]) ? `${bare(s.dc)} on battery` : `${span(s.dc)} on battery`;
  return `This PC goes to sleep after ${span(s.ac)} (${battery}).${tail}`;
}

/** This PC's sleep setting (Windows only; null elsewhere or when it can't be read). */
export function readSleep(): Promise<{ ac: number; dc: number } | null> {
  if (process.platform !== "win32") return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile("powercfg", ["/q", "SCHEME_CURRENT", "SUB_SLEEP", "STANDBYIDLE"], { windowsHide: true, timeout: 10_000 }, (err, stdout) => resolve(err ? null : parseSleep(String(stdout))));
  });
}
