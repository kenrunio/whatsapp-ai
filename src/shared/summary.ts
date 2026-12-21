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
  /** chat id → id of the last message summarised */
  bookmarks: Record<string, string>;
  lastRun: LastRun | null;
  /** where it goes: a group of his own (groupName), or the assistant's group */
  /** his summaries group, the assistant's group, or his own chat (Message yourself) */
  target: "group" | "assistant" | "me";
  groupName: string;
  /** the summaries group, once found (renames are followed) */
  groupId: string;
  /** the name the group's description was last set for */
  descSet: string;
  /** ids of the messages this PC sent last time (not another PC's summary) */
  sentIds: string[];
}

export const SUMMARY_DEFAULTS: SummarySettings = { enabled: false, times: [480, 780, 1080], bookmarks: {}, lastRun: null, target: "group", groupName: "Summaries", groupId: "", descSet: "", sentIds: [] };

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

// ---- the message, built from the AI's answer -------------------------------------------------------

/** One message read for the summary. */
export interface SumMessage {
  id: string;
  from: string;
  me: boolean;
  time: string;
  text: string;
  /** mentions him or replies to one of his messages */
  forMe: boolean;
}

/** One chat read for the summary. */
export interface SumChat {
  chat: string;
  /** a person's messages just before the new ones (at most 2), already seen: context for the AI only */
  earlier?: SumMessage[];
  isGroup: boolean;
  /** digits for a wa.me link; "" = none */
  phone: string;
  /** new messages read */
  count: number;
  /** older new messages left unread past the cap */
  skipped: number;
  messages: SumMessage[];
  /** id of the newest message read: the chat's next bookmark */
  lastId: string;
}

export interface SumInput {
  chats: SumChat[];
  /** chats still unread from before, with nothing new */
  stillUnread: string[];
  startedAt: number;
  /** chats the run couldn't open or read: still unread */
  couldntRead?: string[];
  /** chats read (and summarised) that couldn't be marked unread again: now read */
  leftRead?: string[];
}

/** What the AI answers. */
export interface SumAi {
  people: { chat: string; summary: string }[];
  groups: { chat: string; forYou: string; other: string[] }[];
}

export const SUMMARY_TITLE = "WhatsApp summary";
/** under WhatsApp's limit for one message */
export const MAX_MESSAGE = 60_000;

/** One line, no { }, no doubled full stop at the end. */
const clean = (s: unknown) =>
  String(s ?? "")
    .replace(/[{}]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.\s]+$/, "");

/** Ends with a full stop unless it already ends a sentence ("…?"). */
const sentence = (s: string) => (/[.!?…]$/.test(s) ? s : `${s}.`);

const header = (startedAt: number, part = "") => {
  const d = new Date(startedAt);
  return `*${SUMMARY_TITLE} · ${clock(d)}, ${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}${part}*`;
};

/** The unread messages to summarise: the newest `cap` of those found; `known` is WhatsApp's unread count
 *  when the start of the unread part wasn't found, so the ones not loaded count as skipped too. */
export function pickUnread<T>(fresh: T[], known: number | null, cap: number): { picked: T[]; skipped: number } {
  const picked = fresh.slice(-cap);
  return { picked, skipped: Math.max(0, Math.max(known ?? 0, fresh.length) - picked.length) };
}

/** Left-to-right mark: a WhatsApp line takes its direction from its first letter, so a line starting
 *  with a Hebrew name would turn right to left and jumble the count and the text after it. */
const LTR = "\u200e";

function chatLine(c: SumChat, body: string): string {
  const count = c.skipped > 0 ? `${c.count + c.skipped}, newest ${c.count} read` : `${c.count}`;
  const text = body || `${c.count} new ${c.count === 1 ? "message" : "messages"}`;
  const link = !c.isGroup && /^\d{7,15}$/.test(c.phone) ? ` wa.me/${c.phone}` : "";
  return `${LTR}• *${clean(c.chat)}* (${count}) – ${body ? sentence(text) : text}${link}`;
}

/** The summary as one or more WhatsApp messages; none when no chat has anything new. */
export function summaryMessages(input: SumInput, ai: SumAi): string[] {
  if (!input.chats.length) return [];
  const people = new Map((ai?.people ?? []).map((p) => [chatKey(String(p?.chat ?? "")), p]));
  const groups = new Map((ai?.groups ?? []).map((g) => [chatKey(String(g?.chat ?? "")), g]));
  const personLines = input.chats.filter((c) => !c.isGroup).map((c) => chatLine(c, clean(people.get(chatKey(c.chat))?.summary)));
  const groupEntries = input.chats
    .filter((c) => c.isGroup)
    .map((c) => {
      const g = groups.get(chatKey(c.chat));
      const forYou = clean(g?.forYou);
      const other = (Array.isArray(g?.other) ? g.other : []).map(clean).filter(Boolean);
      const body = [forYou && `For you: ${forYou}`, other.length && `Other discussions: ${other.join(", ")}`].filter((x): x is string => !!x).map(sentence).join(" ");
      return { forYou: !!forYou, line: chatLine(c, body) };
    });
  const groupLines = [...groupEntries.filter((g) => g.forYou), ...groupEntries.filter((g) => !g.forYou)].map((g) => g.line);
  const sections: { title: string; lines: string[] }[] = [];
  if (personLines.length) sections.push({ title: "*People*", lines: personLines });
  if (groupLines.length) sections.push({ title: "*Groups*", lines: groupLines });
  // a mark after each name, so two Hebrew names side by side don't swap places
  const list = (label: string, chats: string[] | undefined) => (chats?.length ? [`${label}: ${chats.map((c) => clean(c) + LTR).join(", ")}`] : []);
  const tail = [
    ...list("Still unread from earlier", input.stillUnread),
    ...list("Couldn't read (open it to check)", input.couldntRead),
    ...list("Read but couldn't mark unread again", input.leftRead),
  ];

  // the parts: each starts with the header (numbered when there is more than one), a section's title
  // is repeated at the top of a part that carries on its lines, and a chat's line is never cut
  const reserve = header(input.startedAt, " (99/99)").length;
  const parts: string[][] = [];
  let cur: string[] = [];
  let size = reserve;
  const len = (lines: string[]) => lines.reduce((s, l) => s + l.length + 1, 0);
  /** `lines`, or `fresh` instead when they start a new part */
  const add = (lines: string[], fresh = lines) => {
    if (cur.length && size + len(lines) > MAX_MESSAGE) {
      parts.push(cur);
      cur = [];
      size = reserve;
      lines = fresh;
    }
    cur.push(...lines);
    size += len(lines);
  };
  // groups' lines are long: a blank line between them
  for (const s of sections) s.lines.forEach((l, n) => add(n === 0 ? ["", s.title, l] : s.title === "*Groups*" ? ["", l] : [l], ["", s.title, l]));
  if (tail.length) add(["", ...tail]);
  parts.push(cur);
  return parts.map((p, n) => [header(input.startedAt, parts.length > 1 ? ` (${n + 1}/${parts.length})` : ""), ...p].join("\n"));
}

/** A chat-list preview of a summary ("WhatsApp summary · 13:00, Sun 20 Dec"). */
/** Was this message a summary he sent in the last `minutes` (from WhatsApp Edith on another PC)? */
export function sentWithin(m: { me: boolean; text: string; time: string; date?: string }, now: Date, minutes: number): boolean {
  if (!m.me || !isSummaryPreview(m.text)) return false;
  const t = /^(\d{1,2}):(\d{2})/.exec(m.time.trim());
  if (!t) return false;
  const [y, mo, d] = m.date ? m.date.split("-").map(Number) : [now.getFullYear(), now.getMonth() + 1, now.getDate()];
  const at = new Date(y, mo - 1, d, +t[1], +t[2]).getTime();
  // minutes only: a message stamped 13:00 was sent between 13:00:00 and 13:00:59
  return at <= now.getTime() && now.getTime() - at < (minutes + 1) * 60_000;
}

export const isSummaryPreview = (preview: string) => new RegExp(`^\\*?${SUMMARY_TITLE} ·`).test(preview.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim());
