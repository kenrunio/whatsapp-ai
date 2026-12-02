// AI conversation, in the page: the form, the panel while it runs, and the loop that carries on the
// open chat — when it is their turn, ask the main process (which holds the conversation, the AI and
// the reply limit) what to do, type the reply into WhatsApp's box a few characters at a time over
// the wait, and press send. This is the only code that sends a WhatsApp message.
//
// It runs only while that chat is the open one (the window may be hidden), stops when the user
// types in the box or sends a message himself, waits while he uses another field, and starts over
// when they write again before the reply is sent.

import { CH, ChatContext, Result } from "../shared/ipc";
import { ConvDecision, ConvForm, ConvView, FORM_DEFAULTS, LIMITS, chunks, replyDelay, stillOurs, theirTurn, tookOver, typingPlan, validateForm, sentSince, knownOnScreen } from "../shared/conversation";
import { chatName, composer, composerText, conversationContext, focusElsewhere, insertAtEnd, isGroupChat, messageTimes, dateOf, dayFirst, newestRow, rowInfos, sendButton, setComposerText } from "./dom";

type Call = <T>(channel: string, ...args: unknown[]) => Promise<Result<T>>;
type Kind = "info" | "ok" | "error" | "busy";

export interface ConvDeps {
  call: Call;
  showStatus: (msg: string, kind: Kind, code?: string) => void;
  /** load older messages until one before `until` is on screen (or there are no more) */
  loadHistory: (until: Date) => Promise<void>;
  /** the AI conversation button in the top bar */
  button: () => HTMLElement | null;
  /** the e2e run: every wait a tenth as long */
  fastTiming: () => boolean;
}

interface Job {
  chat: string;
  /** their message this reply answers (opening: the newest row when it began) */
  forId: string;
  /** its move although they haven't written ("Start by sending a message") */
  opening: boolean;
  /** why it was given up: they wrote again, the chat was left, the user stopped it */
  abort: "" | "restart" | "left" | "stopped";
  sending: boolean;
  /** the box's text as WhatsApp showed it after our last piece */
  lastSeen: string;
  step: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** for WhatsApp's editor to finish with a piece of typing */
const SETTLE_MS = 50;
/** the longest it waits for the user (another field, a menu) while typing a reply */
const HOLD_MAX_MS = 5 * 60_000;
/** the longest it waits for the newest rows to be back on the page after loading older messages */
const BACK_MS = 5000;

export function setupConversation(d: ConvDeps) {
  let view: ConvView | null = null;
  let viewChat: string | null = null;
  let calendar = false;
  let remembered: ConvForm = { ...FORM_DEFAULTS };
  /** their message last answered (or handed back) */
  let answered = "";
  /** when the newest row last changed: they may still be writing */
  let newestId = "";
  let newestAt = 0;
  let job: Job | null = null;
  /** our half-typed reply left in a chat the user switched away from */
  let leftDraft: { chat: string; text: string } | null = null;
  let dialog: HTMLElement | null = null;
  /** shown once: this chat has the name but isn't the one it started in */
  let paused = false;

  const scale = () => (d.fastTiming() ? 0.1 : 1);

  async function refresh(chat: string) {
    const r = await d.call<{ view: ConvView | null; remembered: ConvForm; calendar: boolean }>(CH.convGet, chat);
    if (!r.ok || chatName() !== chat) return;
    view = r.value.view;
    remembered = r.value.remembered;
    calendar = r.value.calendar;
    updateButton();
  }

  function updateButton() {
    const b = d.button();
    if (!b) return;
    const on = !!view?.running;
    b.classList.toggle("waai-hot", on);
    const title = on
      ? `AI conversation: ${view!.sent} of ${view!.form.maxReplies} replies sent${job ? ` — ${job.step}` : " — waiting for them"}. Click to see or stop it.`
      : "AI conversation: let the AI carry on this chat as you, toward a target";
    if (b.title !== title) {
      b.title = title;
      b.setAttribute("aria-label", title);
    }
    if (dialog?.dataset.mode === "panel") fillPanel();
  }

  /** What happened, for the status line (the notification says it too). */
  function outcome(v: ConvView | null, dec?: ConvDecision) {
    if (!v || v.running) return;
    if (dec?.action === "handoff") d.showStatus(`AI conversation stopped — handed back to you: ${dec.reason}`, "error");
    else if (dec?.action === "done") d.showStatus(`AI conversation: target reached. ${dec.reason}`, "ok");
    else if (v.sent >= v.form.maxReplies) d.showStatus(`AI conversation stopped: ${v.sent} ${v.sent === 1 ? "reply" : "replies"} sent — target not reached.`, "error");
  }

  async function stop(chat: string, why: "user" | "took-over" | "error", detail = "") {
    if (job) job.abort = "stopped";
    const r = await d.call<ConvView | null>(CH.convStop, chat, why, detail);
    if (r.ok && chatName() === chat) view = r.value;
    updateButton();
    if (why === "took-over") d.showStatus(`AI conversation stopped — you took over${detail ? ` (${detail})` : ""}.`, "info");
    if (why === "error") d.showStatus(`AI conversation stopped: ${detail}`, "error");
    if (why === "user") d.showStatus("AI conversation stopped.", "info");
  }

  // ---- the loop ------------------------------------------------------------------------------------

  function tick() {
    const chat = chatName();
    if (chat !== viewChat) {
      viewChat = chat;
      view = null;
      if (job && job.chat !== chat) job.abort = "left";
      if (chat) void refresh(chat);
      return;
    }
    if (!view?.running || !chat || isGroupChat()) return;
    // the same name isn't the same chat (two numbers of one company): only where a row it knows is on screen
    const all = rowInfos();
    if (!knownOnScreen(all, view.sentIds, view.startedWithId)) {
      if (job && !job.sending) job.abort = "left";
      if (!paused) d.showStatus(`AI conversation paused: this doesn't look like the chat with ${view.chat} it started in.`, "info");
      paused = true;
      return;
    }
    paused = false;
    // back in a chat we left mid-reply: take out what we had typed (only if it is still just that)
    if (leftDraft && leftDraft.chat === chat) {
      const box = composer();
      if (box && stillOurs(composerText(box), leftDraft.text)) void setComposerText(box, "");
      leftDraft = null;
    }
    const newest = newestRow();
    const now = Date.now();
    if ((newest?.id ?? "") !== newestId) {
      newestId = newest?.id ?? "";
      newestAt = now;
    }
    if (job?.sending) return;
    if (tookOver(all, view.sentIds, view.startedWithId)) return void stop(chat, "took-over", "you sent a message");
    if (job) {
      if (newest && !newest.me && newest.id !== job.forId && !job.abort) job.abort = "restart";
      return;
    }
    if (theirTurn(newest, answered, (now - newestAt) / scale())) void turn(chat, newest!.id);
    // "Start by sending a message": its move first, unless their message is waiting (then that is answered)
    else if (view.form.startFirst && view.sent === 0 && !(newest && !newest.me)) void turn(chat, newest?.id ?? "", true);
  }

  /** Sleep in small steps, giving up as soon as the job is. */
  async function wait(ms: number, j: Job) {
    for (const end = Date.now() + ms; Date.now() < end && !j.abort; ) await sleep(Math.min(100, end - Date.now()));
  }

  async function turn(chat: string, forId: string, opening = false) {
    const j: Job = { chat, forId, opening, abort: "", sending: false, lastSeen: "", step: opening ? "writing the first message" : "reading their message" };
    job = j;
    updateButton();
    try {
      await runTurn(j);
    } finally {
      // given up part-way: take our text out of the box (only if it is still just ours)
      if (j.abort && j.lastSeen) {
        const box = composer();
        if (chatName() === j.chat && box && stillOurs(composerText(box), j.lastSeen)) await setComposerText(box, "");
        else if (j.abort === "left") leftDraft = { chat: j.chat, text: j.lastSeen };
      }
      if (job === j) job = null;
      updateButton();
    }
  }

  async function runTurn(j: Job) {
    const v = view!;
    const t0 = Date.now();
    const delay = replyDelay(v.form.waitSec, Math.random) * scale();
    const since = new Date(t0 - v.form.days * 86_400_000);
    since.setHours(0, 0, 0, 0);
    const ctx: ChatContext = conversationContext(since);

    j.step = "thinking";
    updateButton();
    let r = await d.call<ConvDecision>(CH.convNext, j.chat, ctx, j.opening);
    if (!r.ok && !j.abort && /isn't running/.test(r.error) === false) {
      await wait(3000 * scale(), j);
      if (!j.abort) r = await d.call<ConvDecision>(CH.convNext, j.chat, ctx, j.opening);
    }
    if (j.abort) return;
    if (!r.ok) {
      if (/isn't running/.test(r.error)) return void refresh(j.chat);
      return void stop(j.chat, "error", r.error);
    }
    const dec = r.value;
    if (dec.action === "handoff" || (dec.action === "done" && !dec.text)) {
      answered = j.forId;
      await refresh(j.chat);
      return outcome(view ?? { ...v, running: false }, dec);
    }

    // type it over the rest of the wait, ending as the wait ends
    const plan = typingPlan(dec.text.length, delay, Math.random);
    j.step = "waiting";
    updateButton();
    await wait(t0 + plan.startMs - Date.now(), j);
    if (j.abort) return;
    const start = composer();
    if (!start) return void stop(j.chat, "error", "WhatsApp's message box can't be found.");
    if (composerText(start).trim()) return void stop(j.chat, "took-over", "there is text in the message box");
    const pieces = chunks(dec.text, Math.random);
    const each = plan.durationMs / pieces.length;
    j.step = "typing";
    updateButton();
    // waiting for the user (another field, a menu) or for the box: not for ever
    let held = 0;
    const hold = async () => {
      held += 300;
      await wait(300, j);
      return held <= HOLD_MAX_MS * scale();
    };
    for (let i = 0; i < pieces.length && !j.abort; ) {
      if (chatName() !== j.chat) {
        j.abort = "left";
        break;
      }
      // the user is using another field or a menu: wait for him, don't take the cursor
      if (focusElsewhere()) {
        if (!(await hold())) return void stop(j.chat, "error", "the reply couldn't be typed: WhatsApp was busy for 5 minutes");
        continue;
      }
      const box = composer();
      if (!box) return void stop(j.chat, "error", "WhatsApp's message box can't be found.");
      if (!stillOurs(composerText(box), j.lastSeen)) return void stop(j.chat, "took-over", "the message box changed");
      if (!insertAtEnd(box, pieces[i])) {
        if (!(await hold())) return void stop(j.chat, "error", "the reply couldn't be typed into WhatsApp's message box");
        continue;
      }
      // WhatsApp may rewrite what was typed (":)" → emoji) a moment later: our text is what it shows then
      await sleep(SETTLE_MS);
      j.lastSeen = composerText(box);
      i++;
      await wait(each * (0.6 + Math.random() * 0.8), j);
    }
    if (j.abort) return;
    await sleep(SETTLE_MS);

    // send: the box holds exactly what we typed, nothing with { }, in the same chat
    const box = composer();
    if (chatName() !== j.chat || !box || !stillOurs(composerText(box), j.lastSeen) || /[{}]/.test(j.lastSeen) || !j.lastSeen.trim())
      return void stop(j.chat, "error", "the reply in the message box wasn't as typed, so it wasn't sent");
    const before = newestRow()?.id ?? "";
    const send = sendButton();
    if (!send) return void stop(j.chat, "error", "WhatsApp's send button can't be found.");
    j.sending = true;
    j.step = "sending";
    send.click();
    let sentId = "";
    for (const end = Date.now() + 10_000; Date.now() < end; ) {
      await sleep(100);
      sentId = sentSince(rowInfos(), before, view?.sentIds ?? []);
      if (sentId) break;
    }
    if (!sentId) {
      j.sending = false;
      return void stop(j.chat, "error", "the reply didn't appear in the chat after pressing send");
    }
    j.lastSeen = "";
    answered = j.forId;
    const s = await d.call<ConvView | null>(CH.convSent, j.chat, sentId);
    if (s.ok && chatName() === j.chat) view = s.value;
    j.sending = false;
    if (view && !view.running) outcome(view, dec.action === "done" ? dec : undefined);
  }

  // the user typing (or pasting) in the message box takes over
  const onUser = (e: Event) => {
    if (!view?.running || !e.isTrusted || !viewChat) return;
    const box = composer();
    const t = e.target instanceof Node ? e.target : null;
    if (!box || !t || !box.contains(t)) return;
    if (e instanceof KeyboardEvent && (["Shift", "Control", "Alt", "Meta", "CapsLock", "Tab", "Escape"].includes(e.key) || e.key.startsWith("Arrow"))) return;
    void stop(viewChat, "took-over");
  };
  window.addEventListener("keydown", onUser, true);
  window.addEventListener("paste", onUser, true);

  // ---- the form and the panel ------------------------------------------------------------------------

  function close() {
    dialog?.remove();
    dialog = null;
  }

  function place(el: HTMLElement) {
    const header = document.querySelector<HTMLElement>("#waai-bar")?.closest("header") ?? null;
    const h = header?.getBoundingClientRect();
    el.style.top = `${Math.round((h?.bottom ?? 60) + 8)}px`;
    el.style.right = `${Math.round(h ? window.innerWidth - h.right + 16 : 24)}px`;
    const dark = document.body.classList.contains("dark") || document.documentElement.classList.contains("dark");
    el.classList.toggle("waai-dark", dark);
  }

  function shell(mode: "form" | "panel") {
    close();
    dialog = document.createElement("div");
    dialog.className = "waai waai-conv";
    dialog.dataset.mode = mode;
    dialog.addEventListener("keydown", (e) => {
      e.stopPropagation(); // WhatsApp would send typing to the message box
      if (e.key === "Escape") close();
    });
    place(dialog);
    document.body.append(dialog);
    return dialog;
  }

  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

  function fillPanel() {
    if (!dialog || !view) return;
    const v = view;
    const html = `<div class="waai-conv-title">AI conversation with ${esc(v.chat)}</div>
      <div class="waai-conv-line"><b>Target:</b> ${esc(v.form.target)}</div>
      <div class="waai-conv-line">${v.sent} of ${v.form.maxReplies} replies sent${v.running ? ` — ${job ? esc(job.step) : "waiting for them"}` : " — stopped"}.</div>
      <div class="waai-conv-buttons">${v.running ? '<button type="button" data-act="stop" class="waai-conv-primary">Stop</button>' : ""}<button type="button" data-act="close">Close</button></div>`;
    if (dialog.dataset.html !== html) {
      dialog.innerHTML = html;
      dialog.dataset.html = html;
      dialog.querySelector('[data-act="stop"]')?.addEventListener("click", () => void stop(v.chat, "user"));
      dialog.querySelector('[data-act="close"]')?.addEventListener("click", close);
    }
  }

  function showForm(chat: string) {
    const f = remembered;
    const el = shell("form");
    const num = (name: keyof typeof LIMITS, label: string, value: number) =>
      `<label class="waai-conv-num">${label}<input type="number" name="${name}" min="${LIMITS[name][0]}" max="${LIMITS[name][1]}" step="1" value="${value}"></label>`;
    el.innerHTML = `<div class="waai-conv-title">AI conversation with ${esc(chat)}</div>
      <label>Standing instructions — for every AI conversation<textarea name="standing" rows="2" placeholder="e.g. Don't use emoji. Keep it short. Sign off with just my first name.">${esc(f.standing)}</textarea></label>
      <label>Instructions / context for continuing the conversation<textarea name="instructions" rows="4" placeholder="e.g. My SolarEdge panels stopped producing on Monday. Any weekday morning suits me, not Friday after 12.">${esc(f.instructions)}</textarea></label>
      <label>End target — when is the conversation over?<input type="text" name="target" placeholder="e.g. A technician visit is booked: date and time confirmed" value="${esc(f.target)}"></label>
      <div class="waai-conv-row">${num("maxReplies", "Maximum replies", f.maxReplies)}${num("days", "History (days)", f.days)}${num("waitSec", "Wait (seconds)", f.waitSec)}</div>
      <label class="waai-conv-check"><input type="checkbox" name="startFirst"${f.startFirst ? " checked" : ""}>Start by sending a message (otherwise it waits for theirs)</label>
      ${calendar ? "" : '<div class="waai-conv-note">Google Calendar isn\'t connected: the AI will go by your instructions only for times.</div>'}
      <div class="waai-conv-error" hidden></div>
      <div class="waai-conv-buttons"><button type="button" data-act="start" class="waai-conv-primary">Start</button><button type="button" data-act="close">Cancel</button></div>`;
    el.querySelector('[data-act="close"]')!.addEventListener("click", close);
    el.querySelector('[data-act="start"]')!.addEventListener("click", () => void start(chat, el));
    el.querySelector<HTMLElement>('[name="instructions"]')!.focus();
  }

  async function start(chat: string, el: HTMLElement) {
    const val = (n: string) => el.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${n}"]`)!.value;
    const form: ConvForm = { standing: val("standing").trim(), instructions: val("instructions").trim(), target: val("target").trim(), maxReplies: Number(val("maxReplies")), days: Number(val("days")), waitSec: Number(val("waitSec")), startFirst: el.querySelector<HTMLInputElement>('[name="startFirst"]')!.checked };
    const err = el.querySelector<HTMLElement>(".waai-conv-error")!;
    const bad = validateForm(form);
    if (bad) {
      err.textContent = bad;
      err.hidden = false;
      return;
    }
    if (chatName() !== chat) return close();
    close();
    // the newest message now, before older ones are loaded: scrolled up for them, WhatsApp takes the
    // newest rows off the page and puts them back only a moment after the chat is down again — a
    // message of the user's among them is not one he just sent
    const newest = newestRow()?.id ?? "";
    // the history it should read: load older messages first if they aren't on screen yet
    const since = new Date(Date.now() - form.days * 86_400_000);
    since.setHours(0, 0, 0, 0);
    const times = messageTimes();
    const first = dayFirst(times);
    const oldest = times.map((t) => dateOf(t, first)).find((x) => x);
    if (!oldest || oldest > since) {
      await d.loadHistory(since);
      for (const end = Date.now() + BACK_MS; newest && Date.now() < end && !rowInfos().some((r) => r.id === newest); ) await sleep(100);
    }
    if (chatName() !== chat) return d.showStatus("AI conversation not started: the chat changed.", "error");
    if (!form.startFirst && !newest)
      return d.showStatus("AI conversation not started: there are no messages in this chat to answer. Tick \"Start by sending a message\" to let it write first.", "info");
    const r = await d.call<ConvView>(CH.convStart, chat, form, newest);
    if (!r.ok) return d.showStatus(r.error, "error", r.code);
    view = r.value;
    remembered = form;
    answered = "";
    newestAt = Date.now();
    updateButton();
    d.showStatus(
      `AI conversation started: ${form.startFirst ? "it writes first, then answers" : "it answers"} when it's their turn (up to ${form.maxReplies} replies). Press the button again to see or stop it.`,
      "ok",
    );
  }

  function press() {
    const chat = chatName();
    if (!chat) return;
    if (dialog) return close();
    if (isGroupChat()) return d.showStatus("AI conversations are for chats with one person, not groups.", "info");
    if (view?.running) {
      shell("panel");
      fillPanel();
    } else void refresh(chat).then(() => chatName() === chat && showForm(chat));
  }

  return { press, tick };
}
