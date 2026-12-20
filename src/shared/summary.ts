// AI summary: what the page and the main process share — the settings, the times, chat names as
// bookmarks know them, the time-left estimate, and (pure, so unit-tested) building the message from
// the AI's answer. Design: docs/superpowers/specs/2026-12-20-ai-summary-design.md.

export interface LastRun {
  at: number;
  /** chats summarised */
  chats: number;
  /** why nothing was sent ("Stopped", "Skipped", "Sent from another PC", an error) */
  error?: string;
}

export interface SummarySettings {
  enabled: boolean;
  /** minutes after midnight, sorted */
  times: number[];
  /** chatKey → id of the last message summarised */
  bookmarks: Record<string, string>;
  lastRun: LastRun | null;
}

export const SUMMARY_DEFAULTS: SummarySettings = { enabled: false, times: [480, 780, 1080], bookmarks: {}, lastRun: null };

export const TIMES_LIMIT = [1, 8] as const;

/** null when the times can be saved, else what to tell the user. */
export function validateTimes(times: number[]): string | null {
  if (!Array.isArray(times) || times.length < TIMES_LIMIT[0] || times.length > TIMES_LIMIT[1]) return "Choose from 1 to 8 times a day.";
  if (times.some((t) => !Number.isInteger(t) || t < 0 || t >= 1440)) return "A time isn't valid.";
  if (new Set(times).size !== times.length) return "Two of the times are the same.";
  return null;
}

/** The same chat, however WhatsApp writes its name (direction marks, spaces, case). */
export const chatKey = (chat: string) => chat.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim().toLowerCase();

const pad = (n: number) => String(n).padStart(2, "0");

/** 65 → "01:05" */
export const hhmm = (min: number) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;

/** "8:05" → 485; null if it isn't a 24-hour time */
export function parseHhmm(s: string): number | null {
  const m = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(s ?? "");
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  return h < 24 && mi < 60 ? h * 60 + mi : null;
}

/** A chat with many new messages takes longer to read. */
const weight = (count: number) => 1 + count / 50;

/** Time left for the chats still to read (their new-message counts); null until one is done. */
export function estimateLeftMs(done: { ms: number; count: number }[], left: number[]): number | null {
  if (!done.length) return null;
  const per = done.reduce((s, d) => s + d.ms, 0) / done.reduce((s, d) => s + weight(d.count), 0);
  return Math.round(per * left.reduce((s, c) => s + weight(c), 0));
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const startOfDay = (t: number) => new Date(new Date(t).setHours(0, 0, 0, 0)).getTime();
const clock = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** "Last summary:" in the dialog — "13:02 today · 12 chats", "13:02 yesterday · Stopped", "Sun 13 Dec 13:02 · 3 chats". */
export function lastRunLine(r: LastRun | null, now: number): string {
  if (!r) return "Not yet";
  const d = new Date(r.at);
  const days = Math.round((startOfDay(now) - startOfDay(r.at)) / 86_400_000);
  const when = days === 0 ? `${clock(d)} today` : days === 1 ? `${clock(d)} yesterday` : `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${clock(d)}`;
  return `${when} · ${r.error ?? `${r.chats} ${r.chats === 1 ? "chat" : "chats"}`}`;
}
