// AI conversation: the main process's record of each conversation, by chat name. Kept here, not in
// the page, so a reload of WhatsApp (the connection dropped) doesn't stop it; forgotten when the app
// quits. The reply limit is enforced here, whatever the page does.

import { ConvDecision, ConvForm, ConvView, FORM_DEFAULTS, validateForm } from "../shared/conversation";
import { chatKey as key } from "../shared/summary";

export type StopReason = "user" | "took-over" | "error" | "handoff" | "done" | "limit";

/** What the form remembers: the standing instructions (the same in every chat), and the rest per chat. */
export interface SavedForms {
  forms: Record<string, Omit<ConvForm, "standing">>;
  standing: string;
}

/** The form for a chat: what was last started there, with the standing instructions. */
export function rememberedForm(saved: SavedForms, chat: string): ConvForm {
  const k = Object.keys(saved.forms).find((c) => key(c) === key(chat));
  return { ...FORM_DEFAULTS, ...(k ? saved.forms[k] : {}), standing: saved.standing };
}

/** After starting in a chat: its form kept for it, its standing instructions kept for all chats. */
export function savedWith(saved: SavedForms, chat: string, form: ConvForm): SavedForms {
  const { standing, ...rest } = form;
  const forms = Object.fromEntries(Object.entries(saved.forms).filter(([c]) => key(c) !== key(chat)));
  return { forms: { ...forms, [chat.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim()]: rest }, standing: standing.trim() };
}

export class Conversations {
  private all = new Map<string, ConvView>();
  /** what was agreed, while the closing message is still to be sent */
  private doneReason = new Map<string, string>();

  constructor(private notify: (title: string, body: string) => void) {}

  get(chat: string): ConvView | null {
    return this.all.get(key(chat)) ?? null;
  }

  start(chat: string, form: ConvForm, startedWithId: string, calendar: boolean): ConvView {
    const bad = validateForm(form);
    if (bad) throw new Error(bad);
    const v: ConvView = { chat: chat.trim(), form: { ...form }, sent: 0, sentIds: [], startedWithId, running: true, finishing: false, calendar };
    this.all.set(key(chat), v);
    return v;
  }

  stop(chat: string, why: StopReason, detail = ""): void {
    const v = this.get(chat);
    if (!v?.running) return;
    v.running = false;
    v.finishing = false;
    const body: Record<StopReason, string> = {
      user: "",
      "took-over": "Stopped — you took over.",
      error: `Stopped: ${detail}`,
      handoff: `Handed back to you: ${detail}`,
      done: `Target reached.${detail ? ` ${detail}` : ""}`,
      limit: `${v.sent} ${v.sent === 1 ? "reply" : "replies"} sent — target not reached.`,
    };
    if (body[why]) this.notify(`AI conversation with ${v.chat}`, body[why]);
  }

  /** Is any AI conversation running (the AI summary waits for it)? */
  anyRunning(): boolean {
    return [...this.all.values()].some((v) => v.running);
  }

  mayReply(chat: string): boolean {
    const v = this.get(chat);
    return !!v && v.running && v.sent < v.form.maxReplies;
  }

  /**
   * The AI's decision for this turn: a hand-back, or a target reached with nothing to send, ends it.
   * A new decision replaces a closing message the page never sent (they wrote again, the chat was
   * left, the page reloaded).
   */
  decided(chat: string, d: ConvDecision): ConvDecision {
    const v = this.get(chat);
    if (!v) return d;
    v.finishing = false;
    if (d.action === "handoff") this.stop(chat, "handoff", d.reason);
    else if (d.action === "done" && !d.text) this.stop(chat, "done", d.reason);
    else if (d.action === "done") {
      v.finishing = true;
      this.doneReason.set(key(chat), d.reason);
    }
    return d;
  }


  /** A message the AI typed was sent (its row id). */
  sent(chat: string, rowId: string): ConvView | null {
    const v = this.get(chat);
    if (!v?.running) return v;
    v.sent++;
    if (rowId) v.sentIds.push(rowId);
    if (v.finishing) this.stop(chat, "done", this.doneReason.get(key(chat)) ?? "");
    else if (v.sent >= v.form.maxReplies) this.stop(chat, "limit");
    return v;
  }
}
