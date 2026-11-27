// AI conversation: the main process's record of each conversation, by chat name. Kept here, not in
// the page, so a reload of WhatsApp (the connection dropped) doesn't stop it; forgotten when the app
// quits. The reply limit is enforced here, whatever the page does.

import { ConvDecision, ConvForm, ConvView, validateForm } from "../shared/conversation";

export type StopReason = "user" | "took-over" | "error" | "handoff" | "done" | "limit";

/** The same chat, however WhatsApp writes its name (direction marks, spaces, case). */
const key = (chat: string) => chat.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim().toLowerCase();

export class Conversations {
  private all = new Map<string, ConvView>();
  /** what was agreed, while the closing message is still to be sent */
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

  private doneReason = new Map<string, string>();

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
