// AI conversation: what the page and the main process share — the form and its limits, the AI's
// decision, and (pure, so unit-tested) the timing and turn-taking rules of the loop.

export interface ConvForm {
  /** instructions / context for continuing the conversation */
  instructions: string;
  /** when the conversation is over */
  target: string;
  maxReplies: number;
  /** how far back the chat goes to the AI */
  days: number;
  /** typical wait before each reply */
  waitSec: number;
}

export const FORM_DEFAULTS: ConvForm = { instructions: "", target: "", maxReplies: 10, days: 7, waitSec: 30 };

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
