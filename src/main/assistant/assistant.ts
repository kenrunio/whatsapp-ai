// The AI assistant: answers what he writes in a WhatsApp group of his own (named in Personal Settings;
// the name is also the assistant's). Background reading delivers his messages; the answer goes back
// into that group only, after checking — right before sending — that it is still that group and that
// he is still its only member. Every answer starts with the assistant's name in bold.
// Design: docs/superpowers/specs/2026-12-21-background-reading-design.md §4.


import type { AskInput } from "../ai/assistant";
import type { ToolRunner } from "../ai/client";
import type { Archive } from "../archive/db";
import type { Patch, Settings } from "../settings";
import { clock } from "../tools";
import { MAX_MESSAGE, isSummaryPreview, type SumInput } from "../../shared/summary";
import type { BgChat, BgEvent, BgMsg } from "../../shared/bg";
import type { Memory } from "./memory";
import { assistantRunner } from "./tools";
import { onlyMe, whoIsIn } from "../bg/groups";

export interface AssistantReader {
  call<T>(op: string, ...args: unknown[]): Promise<T>;
}

export interface AssistantDeps {
  reader: AssistantReader;
  archive: () => Archive | null;
  /** its memory (a markdown document, Personal Settings › What it remembers) */
  memory: () => Memory;
  settings: () => Settings;
  save: (p: Patch) => void;
  /** one answer from the AI (with the assistant's tools) */
  ask: (input: AskInput, run: ToolRunner) => Promise<string>;
  now?: () => number;
  pcName?: string;
  /** the diary (counts and reasons only: no names, numbers or text) */
  log?: (entry: Record<string, unknown>) => void;
  /** background reading works (false while a WhatsApp change is being healed) */
  healthy?: () => boolean;
  forwardWindowMs?: number;
  typingEveryMs?: number;
  /** the AI summary's writer, for the ai_summary tool */
  summarize?: (input: SumInput) => Promise<string[]>;
  /** how often the dots after "Thinking" change (each change is a WhatsApp edit) */
  dotsEveryMs?: number;
  limitMs?: number;
}

const HOUR = 3600_000;
const MAX_PER_HOUR = 30;
const CATCH_UP_MS = 12 * HOUR;
const TEXT_KINDS = new Set(["text"]);
const LIKE_FORWARD = new Set(["contact", "location", "poll"]);


/** The group's description: Kenny's wording of 21 December 2026 (what she is, and that she answers only
 *  while his computer is on and connected). */
export const description = (name: string) =>
  `${name} is your AI assistant inside WhatsApp. Only you are in this group. Write a question here and ${name} answers from your WhatsApp chats, calendar, contacts and email. ${name} runs on your computer, not on your phone and can only answer when your computer is on and connected.`;

interface Job {
  q: BgMsg;
  question: string;
  forwarded?: string;
  /** a fixed reply, no AI ("I can only read text") */
  reply?: string;
}

class TooSlow extends Error {}

export class Assistant {
  private queue: Promise<void> = Promise.resolve();
  private pendingForward: { msgs: BgMsg[]; timer: ReturnType<typeof setTimeout> } | null = null;
  private sending = new Set<string>();
  private sentTimes: number[] = [];
  private limitNoticeAt = 0;
  private why = "";
  private stopped = false;

  constructor(private d: AssistantDeps) {}

  private get now() {
    return (this.d.now ?? Date.now)();
  }
  private get s() {
    return this.d.settings().assistant;
  }
  private get name() {
    return this.s.name.trim();
  }
  /** who she is: the group's name */
  private get botName() {
    return botName(this.name);
  }
  private prefix(name = this.botName) {
    return `*${name}:*`;
  }

  stop() {
    this.stopped = true;
    if (this.pendingForward) clearTimeout(this.pendingForward.timer);
    this.pendingForward = null;
  }

  /** Wait for the questions in hand to be answered (tests, quitting). */
  async idle() {
    for (;;) {
      const q = this.queue;
      await q;
      if (q === this.queue && !this.pendingForward) return;
      if (this.pendingForward) await new Promise((r) => setTimeout(r, 10));
    }
  }

  status(): string {
    const s = this.s;
    if (!s.enabled) return "Off";
    if (!this.name) return "Give the assistant a name first.";
    return this.why || `Answering in the group ${this.name}.`;
  }

  private active() {
    const s = this.s;
    return !this.stopped && s.enabled && !!this.name && !!s.groupId;
  }

  private async onlyMe(chatId: string): Promise<boolean> {
    return onlyMe(this.d.reader, chatId);
  }

  /** Find the group: by its remembered id, else by name with only him in it. */
  async findGroup(): Promise<{ ok: boolean; why?: string; chatId?: string }> {
    const s = this.s;
    const fail = (why: string) => {
      this.why = why;
      return { ok: false, why };
    };
    if (!this.name) return fail("Give the assistant a name first.");
    const chats = await this.d.reader.call<BgChat[]>("chats");
    let found = s.groupId ? chats.find((c) => c.id === s.groupId) : undefined;
    if (!found) {
      const named = chats.filter((c) => c.isGroup && c.name.trim() === this.name);
      const mine: BgChat[] = [];
      for (const c of named) if (await this.onlyMe(c.id)) mine.push(c);
      // a group whose name WhatsApp hasn't loaded yet may be his: wait, or he would make a second one
      if (!mine.length && !named.length && chats.some((c) => c.isGroup && unnamed(c))) return fail("WhatsApp hasn't loaded your groups' names yet: try again in a moment.");
      // no group made yet: what to do next, not a complaint that it is missing
      if (!mine.length && !named.length && !s.groupId) return fail(`Press Create the group to make ${groupName(this.name)}.`);
      if (!mine.length) return fail(named.length ? `The group ${this.name} has other people in it: make one with only you.` : `There is no group called ${this.name} with only you in it.`);
      if (mine.length > 1) return fail(`There are ${mine.length} groups called ${this.name}: rename or leave the others.`);
      found = mine[0];
    }
    const why = await this.checkTarget(found.id);
    if (why) return fail(why);
    if (s.groupId !== found.id) this.d.save({ assistant: { groupId: found.id, lastT: s.lastT || this.now } });
    // set once per wording: a group that got an earlier description gets the current one
    const desc = description(this.botName);
    if (this.s.descSet !== desc) {
      try {
        await this.d.reader.call("setDescription", found.id, desc);
        this.d.save({ assistant: { descSet: desc } });
      } catch (e) {
        // tried again next time; why goes to the diary, any number in it taken out
        this.d.log?.({ assistant: "description not set", why: String((e as Error)?.message ?? e).replace(/\d{5,}/g, "#").slice(0, 160) });
      }
    }
    this.why = "";
    return { ok: true, chatId: found.id };
  }

  /** Personal Settings › Create the group: a new group with only him in it, named for the assistant. */
  async createGroup(): Promise<{ ok: boolean; why?: string; chatId?: string }> {
    if (!this.name || /[{}]/.test(this.name) || this.name.length > 96) throw new Error("Give the assistant a name first (without { or }).");
    const name = groupName(this.name);
    const id = await this.d.reader.call<string>("createGroup", name);
    this.d.save({ assistant: { name, groupId: id, descSet: "", lastT: this.now } });
    return this.findGroup();
  }

  /** null = it is still his assistant group (following a rename), else why not. */
  async checkTarget(chatId: string): Promise<string | null> {
    if (!chatId || chatId !== (this.s.groupId || chatId)) return "That isn't the assistant's group.";
    const chats = await this.d.reader.call<BgChat[]>("chats");
    const c = chats.find((x) => x.id === chatId);
    if (!c || !c.isGroup) return `The group ${this.name} is gone.`;
    const who = await whoIsIn(this.d.reader, chatId);
    if (who === "unknown") return `WhatsApp hasn't loaded who is in ${this.name} yet: try again in a moment.`;
    if (who !== "me") return `Someone else is in ${this.name}: not answering until it's only you.`;
    // a rename is followed; a name WhatsApp hasn't loaded yet reads as the group's number and is not one
    const name = c.name.trim();
    if (name && !unnamed(c) && name !== this.name) this.d.save({ assistant: { name } });
    return null;
  }

  /** What this app sent (answers, summaries, self-healing's marker): never a question. */
  private isAnswer(m: BgMsg): boolean {
    if (this.s.answered.includes(m.id)) return true;
    if ((this.d.settings().summary.sentIds ?? []).includes(m.id) || isSummaryPreview(m.text)) return true;
    if (/^🔧 Checking WhatsApp's format \(automatic\) · [A-Z0-9]{5}$/u.test(m.text.trim())) return true;
    if (this.sending.has(m.text)) return true;
    return /^\*[^*\n]{1,60}:\*/.test(m.text) && m.text.startsWith(this.prefix());
  }

  private isQuestion(m: BgMsg): boolean {
    return m.chatId === this.s.groupId && m.fromMe && !this.isAnswer(m);
  }

  onEvent(e: BgEvent) {
    if (e.kind !== "msg" || !this.active() || !this.isQuestion(e.msg)) return;
    // with reading broken the question may not read right: catch-up after healing takes it
    if (this.d.healthy && !this.d.healthy()) return;
    this.take(e.msg);
  }

  /** questions already taken (a reload re-sends them as catch-up while they wait) */
  private taken = new Set<string>();

  private take(m: BgMsg) {
    if (this.taken.has(m.id) || this.s.answered.includes(m.id)) return;
    this.taken.add(m.id);
    if (this.taken.size > 2000) this.taken = new Set([...this.taken].slice(-1000));
    if (m.forwarded || LIKE_FORWARD.has(m.kind)) {
      // held for a minute: his next message is the question about it
      if (this.pendingForward) {
        clearTimeout(this.pendingForward.timer);
        this.pendingForward.msgs.push(m);
      } else this.pendingForward = { msgs: [m], timer: setTimeout(() => undefined, 0) };
      this.pendingForward.timer = setTimeout(() => this.flushForward(), this.d.forwardWindowMs ?? 60_000);
      return;
    }
    const fwd = this.pendingForward;
    if (fwd) {
      clearTimeout(fwd.timer);
      this.pendingForward = null;
    }
    const forwarded = fwd ? fwd.msgs.map(textOf).join("\n\n") : undefined;
    if (!TEXT_KINDS.has(m.kind) && !m.text.trim()) this.enqueue({ q: m, question: "", reply: "I can only read text." });
    else this.enqueue({ q: m, question: m.text, forwarded });
  }

  private flushForward() {
    const fwd = this.pendingForward;
    if (!fwd) return;
    this.pendingForward = null;
    this.enqueue({ q: fwd.msgs[fwd.msgs.length - 1], question: "What is this about?", forwarded: fwd.msgs.map(textOf).join("\n\n") });
  }

  private enqueue(job: Job) {
    this.queue = this.queue.then(() => this.answer(job)).catch(() => undefined);
  }

  /** Questions asked while this PC was off: the last 12 hours answered, older ones named in one line. */
  async catchUpQuestions(): Promise<void> {
    if (!this.active() || (this.d.healthy && !this.d.healthy())) return;
    const s = this.s;
    const since = s.lastT || this.now;
    if (!s.lastT) this.d.save({ assistant: { lastT: since } });
    const msgs = (await this.d.reader.call<BgMsg[]>("messages", s.groupId, { sinceMs: since, loadEarlier: true, max: 200 })).filter((m) => this.isQuestion(m)).sort((a, b) => a.t - b.t);
    if (!msgs.length) return;
    const old = msgs.filter((m) => this.now - m.t > CATCH_UP_MS);
    const recent = msgs.filter((m) => this.now - m.t <= CATCH_UP_MS);
    if (old.length) {
      const last = old[old.length - 1];
      const list = old.map((m) => `“${(textOf(m) || "(no text)").slice(0, 200)}”`).join(", ");
      this.enqueue({ q: last, question: "", reply: `Missed while this PC was off: ${list}` });
    }
    for (const m of recent) this.take(m);
  }

  private async history(): Promise<{ q: string; a: string }[]> {
    try {
      const msgs = (await this.d.reader.call<BgMsg[]>("messages", this.s.groupId, { sinceMs: this.now - 7 * 24 * HOUR, max: 60 })).sort((a, b) => a.t - b.t);
      const out: { q: string; a: string }[] = [];
      let q: string | null = null;
      for (const m of msgs) {
        if (!m.fromMe || isThinkingLine(m.text.slice(this.prefix().length).trim())) continue;
        if (this.isAnswer(m)) {
          if (q !== null) out.push({ q, a: m.text.replace(/^\*[^*\n]{1,60}:\*\s*/, "").replace(/(^|\n)(\s*(?:[-•*]\s+|\d+[.)]\s+|>\s*)?)_(.*?)_(?=\n|$)/g, "$1$2$3").slice(0, 2000) });
          q = null;
        } else q = textOf(m).slice(0, 2000);
      }
      return out.slice(-10);
    } catch {
      return [];
    }
  }

  /** when the "someone else is in the group" line was last sent */
  private othersNoticeAt = 0;

  /** Someone else is in the group: the AI isn't asked. One fixed line (no AI, nothing read from his
   *  WhatsApp) says why, at most every 10 minutes; the only thing ever sent into a group with others. */
  private async othersInGroup(groupId: string, why: string, thinkingId = "") {
    this.why = why;
    // a thinking line already out (someone joined while the AI worked) always becomes this line
    if (!thinkingId && this.now - this.othersNoticeAt < 10 * 60_000) return;
    this.othersNoticeAt = this.now;
    const who = this.d.settings().ai.myName.trim().replace(/[{}*]/g, "") || "this phone's owner";
    const line = `${this.prefix()} For security reasons, I can only respond to ${who}. Other people have been added to this group, so I can't use it to respond.`;
    try {
      await this.put(groupId, [line], thinkingId);
    } catch {
      // the status in Personal Settings still says why
    }
  }

  /** Sends the parts; the first replaces the thinking line when there is one (WhatsApp's edit). If the
   *  edit fails the thinking line is deleted and the part sent as a new message. Returns the ids. */
  private async put(groupId: string, parts: string[], thinkingId = ""): Promise<string[]> {
    const ids: string[] = [];
    for (const [i, p] of parts.entries()) {
      if (i === 0 && thinkingId) {
        try {
          await this.d.reader.call("editText", groupId, thinkingId, p);
          continue;
        } catch {
          try {
            await this.d.reader.call("revoke", groupId, thinkingId);
          } catch {
            // left as it is: the answer still follows
          }
        }
      }
      this.sending.add(p);
      try {
        ids.push(await this.d.reader.call<string>("sendText", groupId, p));
      } finally {
        this.sending.delete(p);
        if (ids.length) this.d.save({ assistant: { answered: [...this.s.answered, ...ids].slice(-300) } });
      }
    }
    return ids;
  }

  private async answer(job: Job) {
    if (!this.active()) return;
    const groupId = this.s.groupId;
    const qId = job.q.id;
    this.d.save({ assistant: { lastT: Math.max(this.s.lastT, job.q.t) } });
    // checked first, before anything goes to the AI: only him in the group
    try {
      if (!(await this.onlyMe(groupId))) return await this.othersInGroup(groupId, `Someone else is in ${this.name}: not answering until it's only you.`);
    } catch (e) {
      this.why = `Couldn't check the group: ${e instanceof Error ? e.message : String(e)}`;
      return;
    }
    // the answer limit
    this.sentTimes = this.sentTimes.filter((t) => this.now - t < HOUR);
    if (this.sentTimes.length >= MAX_PER_HOUR) {
      if (this.now - this.limitNoticeAt < HOUR) return;
      this.limitNoticeAt = this.now;
      const again = new Date(this.sentTimes[0] + HOUR);
      job = { ...job, reply: `That's ${MAX_PER_HOUR} answers this hour: I'll answer again from ${String(again.getHours()).padStart(2, "0")}:${String(again.getMinutes()).padStart(2, "0")}.` };
    }

    const calls = this.d.reader;
    const quiet = async (op: string, ...args: unknown[]) => {
      try {
        await calls.call(op, ...args);
      } catch {
        // the reaction and typing are only signs
      }
    };
    let text: string;
    const saved: { added: string[]; removed: string[]; summary?: string } = { added: [], removed: [] };
    let typing: ReturnType<typeof setInterval> | null = null;
    let thinkingId = "";
    let dots: ReturnType<typeof setInterval> | null = null;
    let dotEdit: Promise<unknown> = Promise.resolve();
    if (job.reply !== undefined) text = job.reply;
    else {
      // 👀 under his question, and a thinking line at once (WhatsApp shows him no typing of his own);
      // its dots come one a second and go again (each a WhatsApp edit); the line becomes the answer
      await quiet("react", groupId, qId, "👀");
      // sent without its dots and edited at once (Kenny, 21 December 2026): WhatsApp's "Edited" is then there
      // before the dots are, so they don't jump aside when it appears
      const thinking = thinkingStart(this.prefix());
      this.sending.add(thinking);
      try {
        thinkingId = await calls.call<string>("sendText", groupId, thinking);
        this.d.save({ assistant: { answered: [...this.s.answered, thinkingId].slice(-300) } });
      } catch {
        // the 👀 and the typing still show it works
      } finally {
        this.sending.delete(thinking);
      }
      if (thinkingId) {
        let step = 0;
        let busy = true;
        const id = thinkingId;
        dotEdit = calls
          .call("editText", groupId, id, thinkingLine(this.prefix(), sweep(0)))
          .catch(() => undefined)
          .finally(() => (busy = false));
        dots = setInterval(() => {
          if (busy) return; // WhatsApp slow: skip a beat rather than queue edits
          busy = true;
          // one place a step, sweeping right and back
          dotEdit = calls
            .call("editText", groupId, id, thinkingLine(this.prefix(), sweep(++step)))
            .catch(() => {
              if (dots) clearInterval(dots); // an edit failed: the dots stop, the answer still replaces the line
            })
            .finally(() => (busy = false));
        }, this.d.dotsEveryMs ?? 667);
      }
      await quiet("typing", groupId, true);
      typing = setInterval(() => void quiet("typing", groupId, true), this.d.typingEveryMs ?? 8000);
      try {
        const memory = this.d.memory();
        const input: AskInput = {
          name: this.botName,
          myName: this.d.settings().ai.myName,
          clock: clock(this.d.settings().calendar.timeZone, this.now),
          search: !!this.d.archive(),
          about: memory.about(),
          memory: memory.notes(),
          history: await this.history(),
          question: job.question,
          ...(job.forwarded ? { forwarded: job.forwarded } : {}),
        };
        const run = assistantRunner({ archive: this.d.archive, memory: this.d.memory, settings: this.d.settings(), question: job.question, saved, live: { reader: this.d.reader, summarize: this.d.summarize } });
        let timer: ReturnType<typeof setTimeout> | undefined;
        const limit = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new TooSlow()), this.d.limitMs ?? 120_000);
        });
        try {
          text = (await Promise.race([this.d.ask(input, run), limit])) || "I couldn't find it.";
          // asked for the AI summary: it is the answer, as it was written
          if (saved.summary) text = saved.summary;
        } finally {
          clearTimeout(timer);
        }
      } catch (e) {
        text = e instanceof TooSlow ? "That took too long, try asking it more narrowly." : `I couldn't answer that: ${e instanceof Error ? e.message : String(e)}`;
      } finally {
        if (typing) clearInterval(typing);
        if (dots) clearInterval(dots);
        await dotEdit; // a dot still on its way must not land after the answer
        await quiet("typing", groupId, false);
      }
    }

    const notes = [...saved.added.map((t) => `📝 Remembered: ${t}`), ...saved.removed.map((t) => `🗑 Forgotten: ${t}`)];
    const body = `${text.replace(/[{}]/g, "").trim()}${notes.length ? `\n\n${notes.join("\n")}` : ""}`;

    // checked right before sending
    const why = await this.checkTarget(groupId).catch((e) => `Couldn't check the group: ${e instanceof Error ? e.message : String(e)}`);
    if (why) {
      await quiet("react", groupId, qId, "");
      if (thinkingId && why.startsWith("Someone else")) return await this.othersInGroup(groupId, why, thinkingId);
      this.why = why;
      return;
    }
    this.why = "";
    const parts = split(`${this.prefix()} ${italics(body)}`, MAX_MESSAGE);
    try {
      await this.put(groupId, parts, thinkingId);
    } catch (e) {
      this.why = `Couldn't send the answer: ${e instanceof Error ? e.message : String(e)}`;
    }
    this.sentTimes.push(this.now);
    if (job.reply === undefined) await quiet("react", groupId, qId, "");
    await quiet("markUnread", groupId);
  }
}

function textOf(m: BgMsg): string {
  return m.text.trim() || `(${m.kind})`;
}

/** WhatsApp hasn't loaded this chat's name: the page gives its number instead (src/preload/internals.ts). */
const unnamed = (c: BgChat) => c.name.trim() === c.id.split("@")[0];

/** The group is called whatever he names the assistant, and she answers under that name (Kenny, 21 December
 *  2026, after trying "Edith AI" with the first name only: whatever the user names the group is fine). */
export const groupName = (name: string) => name.trim();
export const botName = (group: string) => group.trim();

/** The thinking line: three dots with the large one hopping along and back, like the "typing…" bubble
 *  (each step a WhatsApp edit). Kenny's choice of 22 December 2026: no cloud; the 💭 with small dots
 *  looked faint, and before that came braille dots (gaps that read as two eyes) and ooOOOoo. */
export const DOT_FIELD = 3;
const DASH = 1;
export const thinkingLine = (prefix: string, at: number) => `${prefix} ${Array.from({ length: DOT_FIELD }, (_, i) => (i === at ? "●" : "•")).join(" ")}`;
/** how it goes out, before its first edit: all small */
export const thinkingStart = (prefix: string) => `${prefix} ${Array(DOT_FIELD).fill("•").join(" ")}`;
/** the large dot's place at step n: 0, 1, 2, 1, 0, 1, … */
export const sweep = (n: number) => {
  const end = DOT_FIELD - DASH;
  const k = n % (2 * end);
  return k <= end ? k : 2 * end - k;
};
/** also the forms earlier versions sent (still in the group) */
const isThinkingLine = (rest: string) => /^[●•](?: [●•]){2}$/u.test(rest) || /^💭(?: Thinking(?:\.{0,3}|…)|\s*[\u2800\u2804\u2812]+|\s*[oO]{7}|\s*[.·]{5,7})?$/u.test(rest);

/** Her answers in italics, line by line (WhatsApp's _…_ shows on his phone too, unlike a colour): a
 *  list's or quote's mark stays outside; a line with an _ of its own, or a code block, is left as it is. */
export function italics(text: string): string {
  let code = false;
  return text
    .split("\n")
    .map((line) => {
      if (/^\s*```/.test(line)) code = !code;
      const m = /^(\s*(?:[-•*]\s+|\d+[.)]\s+|>\s*)?)(.*?)\s*$/u.exec(line)!;
      if (code || /^\s*```/.test(line) || !m[2] || line.includes("_")) return line;
      return `${m[1]}_${m[2]}_`;
    })
    .join("\n");
}

/** Split at line breaks into parts of at most max characters. */
export function split(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf("\n", max);
    if (cut < max / 2) cut = max;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}
