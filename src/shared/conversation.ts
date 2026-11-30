// AI conversation: what the page and the main process share — the form and its limits, the AI's
// decision, and (pure, so unit-tested) the timing and turn-taking rules of the loop.

export interface ConvForm {
  /** the user's rules for every AI conversation ("no emoji, keep it short"); optional */
  standing: string;
  /** instructions / context for continuing the conversation */
  instructions: string;
  /** when the conversation is over */
  target: string;
  maxReplies: number;
  /** how far back the chat goes to the AI */
  days: number;
  /** typical wait before each reply */
  waitSec: number;
  /** the AI writes first, without waiting for them (else it waits for their message) */
  startFirst: boolean;
}

export const FORM_DEFAULTS: ConvForm = { standing: "", instructions: "", target: "", maxReplies: 10, days: 7, waitSec: 30, startFirst: true };

export const LIMITS = { maxReplies: [1, 50], days: [1, 90], waitSec: [5, 3600] } as const;

const LABEL: Record<keyof typeof LIMITS, string> = { maxReplies: "Maximum replies", days: "Context history (days)", waitSec: "Response wait (seconds)" };

/** null when the form can start a conversation, else what to tell the user. */
export function validateForm(f: ConvForm): string | null {
  if (!f.instructions?.trim()) return "Write the instructions / context first.";
  if (!f.target?.trim()) return "Write the end target first: when is the conversation over?";
  for (const k of Object.keys(LIMITS) as (keyof typeof LIMITS)[]) {
    const [lo, hi] = LIMITS[k];
    const v = f[k];
    if (!Number.isInteger(v) || v < lo || v > hi) return `${LABEL[k]} must be a whole number from ${lo} to ${hi}.`;
  }
  return null;
}

/** What the AI decided to do with their latest message. */
export interface ConvDecision {
  action: "reply" | "done" | "handoff";
  /** the message to send (reply; optional closing message for done) */
  text: string;
  /** why (done: what was agreed; handoff: what the user needs to answer) */
  reason: string;
}

// ---- the loop's rules (pure: `rand` is Math.random in the app, fixed in tests) ----------------------

/** They may still be writing: answer only after this long without a new message. */
export const QUIET_MS = 4000;

/** How long to wait before a reply is sent: the wait time ±25%. */
export const replyDelay = (waitSec: number, rand: () => number) => waitSec * 1000 * (0.75 + rand() * 0.5);

/**
 * When to start typing and for how long, so the typing ends as the wait does: 0.15–0.25 s a
 * character, at least 2 s, at most 80% of the wait.
 */
export function typingPlan(chars: number, delayMs: number, rand: () => number): { startMs: number; durationMs: number } {
  const durationMs = Math.round(Math.min(Math.max(chars * (150 + rand() * 100), 2000), 0.8 * delayMs));
  return { startMs: Math.round(delayMs - durationMs), durationMs };
}

/** The text in pieces of 1–3 characters as a person sees them (an emoji, a Hebrew letter with its marks). */
export function chunks(text: string, rand: () => number): string[] {
  const g = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)].map((s) => s.segment);
  const out: string[] = [];
  for (let i = 0; i < g.length; ) {
    const n = 1 + Math.floor(rand() * 3);
    out.push(g.slice(i, i + n).join(""));
    i += n;
  }
  return out;
}

/** A message row: WhatsApp's id, and whether it is the user's. */
export interface RowInfo {
  id: string;
  me: boolean;
}

/** Their newest message is unanswered, and nothing new has come for QUIET_MS. */
export const theirTurn = (newest: RowInfo | null, answered: string, quietForMs: number) =>
  !!newest && !newest.me && newest.id !== answered && quietForMs >= QUIET_MS;

/**
 * The rows after the newest one we know (`known` ids). WhatsApp may drop old rows from the screen:
 * if none of the known ones is there, only the newest row.
 */
function after(rows: RowInfo[], known: string[]): RowInfo[] {
  let from = -1;
  rows.forEach((r, i) => known.includes(r.id) && (from = i));
  return from >= 0 ? rows.slice(from + 1) : rows.slice(-1);
}

/** A message of the user's that the AI didn't send (from his phone, or typed here): he took over. */
export const tookOver = (rows: RowInfo[], sentIds: string[], startedWithId: string) =>
  after(rows, [startedWithId, ...sentIds]).some((r) => r.me && !sentIds.includes(r.id));

/**
 * This is the chat it started in: a row it knows (the newest when it started, or one it sent) is on
 * screen. Chats are told apart by name, and two chats can share one (two numbers of one company).
 */
export const knownOnScreen = (rows: RowInfo[], sentIds: string[], startedWithId: string) =>
  // started in an empty chat (to write first): that chat, until it has its first message
  (!rows.length && !startedWithId && !sentIds.length) ||
  rows.some((r) => !!r.id && (r.id === startedWithId || sentIds.includes(r.id)));

/** The message the AI just sent: the first of the user's rows after `before` (theirs may follow it at once). */
export const sentSince = (rows: RowInfo[], before: string, sentIds: string[]) =>
  after(rows, [before]).find((r) => r.me && !sentIds.includes(r.id))?.id ?? "";

/** The message box still holds just what the AI typed, as WhatsApp showed it after the last piece. */
export const stillOurs = (boxText: string, lastSeen: string) => flat(boxText) === flat(lastSeen);

const flat = (s: string) => s.replace(/\s+/g, " ").trim();

/** A conversation as the main process keeps it (and the page sees it). */
export interface ConvView {
  chat: string;
  form: ConvForm;
  sent: number;
  /** the rows of the messages the AI sent */
  sentIds: string[];
  /** the newest row when it started (a message of his from before doesn't mean he took over) */
  startedWithId: string;
  running: boolean;
  /** the target is reached: only the closing message is left to send */
  finishing: boolean;
  /** Google Calendar was connected when it started */
  calendar: boolean;
}
