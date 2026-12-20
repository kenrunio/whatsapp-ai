// AI summary, in the page: the dialog (the chat's ⋮ menu › AI summary), the warning before a run that
// can't wait for the PC to be idle, the cover while it runs, and the run itself — open each unread
// chat, read its new messages, mark it unread again at once; have the main process write the summary;
// send it into his own chat and mark that unread too. Besides an AI conversation, this is the only
// code that sends a WhatsApp message, and only into his own chat (checked just before sending).
// Design: docs/superpowers/specs/2026-12-20-ai-summary-design.md.

import { CH, Result, SummaryOutcome, SummaryStart, SummaryView } from "../shared/ipc";
import { SumChat, chatKey, estimateLeftMs, hhmm, isSummaryPreview, parseHhmm, pickUnread, sentWithin, validateTimes } from "../shared/summary";
import {
  allFilterButton,
  chatListScroller,
  chatName,
  chatPhone,
  composer,
  composerText,
  isGroupChat,
  isSelfChatOpen,
  isSelfRow,
  listRows,
  markUnreadViaMenu,
  mentionsMe,
  messageScroller,
  messageYourselfEntry,
  newChatButton,
  newestRow,
  openRow,
  repliesToMe,
  rowMessages,
  rowName,
  rowPreview,
  isChatOpen,
  lookUpPhone,
  rowLooksGroup,
  rowUnread,
  rows,
  rowsAfter,
  sendButton,
  setComposerText,
  unreadDivider,
  unreadFilterButton,
} from "./dom";

type Call = <T>(channel: string, ...args: unknown[]) => Promise<Result<T>>;
type Kind = "info" | "ok" | "error" | "busy";

export interface SummaryDeps {
  call: Call;
  showStatus: (msg: string, kind: Kind) => void;
  myName: () => string;
  /** the e2e run: every wait a tenth as long */
  fastTiming: () => boolean;
}

/** at most this many new messages are read from one chat */
const CAP = 300;
/** outcomes that aren't failures */
const QUIET = new Set(["Stopped", "Skipped", "Sent from another PC"]);

class Stopped extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const dark = () => document.body.classList.contains("dark") || document.documentElement.classList.contains("dark");
const flat = (s: string) => s.replace(/\s+/g, " ").trim();

/** "12s", "2m 5s" (DESIGN §9) */
const duration = (ms: number) => {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};

export function setupSummary(d: SummaryDeps) {
  let dialog: HTMLElement | null = null;
  let cover: HTMLElement | null = null;
  let warnEl: HTMLElement | null = null;
  let running = false;
  let stopRequested = false;
  /** resolves when he presses Stop (so a wait for the AI can end at once) */
  let stopSignal: Promise<null> = new Promise(() => {});
  let fireStop = () => {};
  /** chats this run opened and marked unread again */
  const readInRun = new Set<string>();
  /** chatKey → numbers looked up in this run ("" = none shown) */
  let phonesFound: Record<string, string> = {};

  const scale = () => (d.fastTiming() ? 0.1 : 1);
  const wait = (ms: number) => sleep(ms * scale());

  async function until(ok: () => boolean, ms: number): Promise<boolean> {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (ok()) return true;
    return ok();
  }

  // ---- the dialog --------------------------------------------------------------------------------

  function closeDialog() {
    dialog?.remove();
    dialog = null;
    document.removeEventListener("mousedown", outside, true);
  }

  function outside(e: MouseEvent) {
    if (dialog && !dialog.contains(e.target as Node)) closeDialog();
  }

  function timeInputs(times: number[]) {
    return times.map((t) => `<input type="time" name="time" value="${hhmm(t)}" required>`).join("");
  }

  async function openDialog() {
    closeDialog();
    const r = await d.call<SummaryView>(CH.sumGet);
    if (!r.ok) return d.showStatus(r.error, "error");
    const v = r.value;
    const el = document.createElement("div");
    el.className = `waai waai-conv waai-summary${dark() ? " waai-dark" : ""}`;
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", "AI summary");
    el.innerHTML = `<div class="waai-conv-title">AI summary</div>
      <div class="waai-conv-note">Sends you a summary of your unread chats, in your own chat.</div>
      <label class="waai-conv-check"><input type="checkbox" name="enabled"${v.enabled ? " checked" : ""}> Send me a summary</label>
      <label>Times a day<input type="number" name="count" min="1" max="8" value="${v.times.length}"></label>
      <div class="waai-summary-at"><span>At (this PC's time)</span><div class="waai-summary-times">${timeInputs(v.times)}</div></div>
      <div class="waai-conv-note">Last summary: ${esc(v.line)}</div>
      <div class="waai-conv-note waai-conv-error" role="alert"></div>
      <div class="waai-conv-buttons"><button type="button" data-act="now">Summarize now</button><span class="waai-summary-gap"></span><button type="button" data-act="cancel">Cancel</button><button type="button" data-act="save" class="waai-conv-primary">Save</button></div>`;
    const q = <T extends HTMLElement>(s: string) => el.querySelector<T>(s)!;
    const error = (msg: string) => (q(".waai-conv-error").textContent = msg);
    const times = () => [...el.querySelectorAll<HTMLInputElement>('[name="time"]')].map((i) => parseHhmm(i.value) ?? -1);
    q<HTMLInputElement>('[name="count"]').addEventListener("input", (e) => {
      const n = Number((e.target as HTMLInputElement).value);
      if (!Number.isInteger(n) || n < 1 || n > 8) return;
      const t = times().filter((x) => x >= 0).slice(0, n);
      while (t.length < n) {
        let next = ((t.at(-1) ?? 420) + 60) % 1440;
        while (t.includes(next)) next = (next + 60) % 1440;
        t.push(next);
      }
      q(".waai-summary-times").innerHTML = timeInputs(t);
    });
    q('[data-act="cancel"]').addEventListener("click", closeDialog);
    q('[data-act="save"]').addEventListener("click", async () => {
      const t = times();
      const bad = validateTimes(t);
      if (bad) return error(bad);
      const s = await d.call<SummaryView>(CH.sumSave, q<HTMLInputElement>('[name="enabled"]').checked, t);
      if (!s.ok) return error(s.error);
      closeDialog();
      d.showStatus(s.value.enabled ? `AI summary: ${s.value.times.map(hhmm).join(", ")} every day.` : "AI summary is off.", "ok");
    });
    q('[data-act="now"]').addEventListener("click", async () => {
      const s = await d.call<boolean>(CH.sumNow);
      if (!s.ok) return error(s.error);
      closeDialog();
    });
    el.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeDialog();
      }
    });
    document.body.append(el);
    dialog = el;
    document.addEventListener("mousedown", outside, true);
    q<HTMLInputElement>('[name="enabled"]').focus();
  }

  // ---- the warning ---------------------------------------------------------------------------------

  function warn(seconds: number) {
    warnEl?.remove();
    const el = document.createElement("div");
    el.className = `waai waai-summary-warn${dark() ? " waai-dark" : ""}`;
    el.setAttribute("role", "status");
    let left = seconds;
    const draw = () => (el.innerHTML = `AI summary starts in ${left}s · <button type="button" data-act="skip">Not now</button>`);
    draw();
    const timer = setInterval(() => {
      left--;
      if (left <= 0 || !el.isConnected) {
        clearInterval(timer);
        el.remove();
        if (warnEl === el) warnEl = null;
      } else draw();
    }, 1000);
    el.addEventListener("click", (e) => {
      if (!(e.target as Element).closest('[data-act="skip"]')) return;
      clearInterval(timer);
      el.remove();
      warnEl = null;
      void d.call(CH.sumSkip);
    });
    document.body.append(el);
    warnEl = el;
  }

  // ---- the cover -----------------------------------------------------------------------------------

  function onEscape(e: KeyboardEvent) {
    // only his own Escape: the run presses one itself to close a menu
    if (e.key !== "Escape" || !cover || !e.isTrusted) return;
    e.preventDefault();
    e.stopPropagation();
    requestStop();
  }

  function requestStop() {
    stopRequested = true;
    step("Stopping…");
    fireStop();
  }

  function showCover() {
    cover?.remove();
    cover = document.createElement("div");
    cover.id = "waai-summary-cover";
    cover.className = `waai waai-summary-cover${dark() ? " waai-dark" : ""}`;
    cover.setAttribute("role", "dialog");
    cover.setAttribute("aria-modal", "true");
    cover.setAttribute("aria-label", "AI summary");
    cover.innerHTML = `<div class="waai-summary-card">
        <div class="waai-conv-title">Generating your WhatsApp summary…</div>
        <progress max="1" value="0"></progress>
        <div class="waai-summary-step" role="status">Looking for unread chats…</div>
        <div class="waai-conv-note waai-summary-left"></div>
        <div class="waai-conv-buttons"><button type="button" data-act="stop">Stop</button></div>
      </div>`;
    cover.querySelector('[data-act="stop"]')!.addEventListener("click", requestStop);
    document.body.append(cover);
    document.addEventListener("keydown", onEscape, true);
    cover.querySelector<HTMLElement>('[data-act="stop"]')!.focus();
  }

  function hideCover() {
    cover?.remove();
    cover = null;
    document.removeEventListener("keydown", onEscape, true);
  }

  function step(text: string, progress?: number, leftMs?: number | null) {
    if (!cover) return;
    cover.querySelector(".waai-summary-step")!.textContent = text;
    if (progress !== undefined) cover.querySelector("progress")!.value = progress;
    if (leftMs !== undefined) cover.querySelector(".waai-summary-left")!.textContent = leftMs === null ? "Estimating time left…" : `About ${duration(leftMs)} left`;
  }

  const checkStop = () => {
    if (stopRequested) throw new Stopped();
  };

  // ---- the run -------------------------------------------------------------------------------------

  /** The chat list's row for a chat, scrolling the list to find it (WhatsApp draws only the rows on screen). */
  async function findRow(match: (row: HTMLElement) => boolean): Promise<HTMLElement | null> {
    const here = listRows().find(match);
    if (here) return here;
    const list = chatListScroller();
    if (!list) return null;
    list.scrollTop = 0;
    for (;;) {
      await wait(150);
      const row = listRows().find(match);
      if (row) {
        row.scrollIntoView({ block: "nearest" });
        return row;
      }
      if (list.scrollTop + list.clientHeight >= list.scrollHeight - 2) return null;
      list.scrollTop += Math.max(100, list.clientHeight * 0.8);
    }
  }

  const named = (chat: string) => (row: HTMLElement) => chatKey(rowName(row)) === chatKey(chat);

  /** Open a chat and wait for its messages to settle. */
  async function open(row: HTMLElement, chat: string): Promise<boolean> {
    openRow(row);
    if (!(await until(() => isChatOpen(chat), 5000))) return false;
    await wait(400);
    let n = -1;
    await until(() => {
      const now = rows().length;
      const same = now === n;
      n = now;
      return same && now > 0;
    }, 2000);
    return true;
  }

  const unreadFilterOn = () => {
    const chip = unreadFilterButton();
    return chip?.getAttribute("aria-selected") === "true" || chip?.getAttribute("aria-pressed") === "true";
  };

  /** The unread chats in the chat list (not his own); `count` 0 = only marked unread. */
  async function unreadChats(): Promise<{ chat: string; count: number; group: boolean }[]> {
    const chip = unreadFilterButton();
    const wasOn = chip?.getAttribute("aria-selected") === "true" || chip?.getAttribute("aria-pressed") === "true";
    if (chip && !wasOn) {
      chip.click();
      await wait(300);
    }
    const found = new Map<string, { chat: string; count: number; group: boolean }>();
    const list = chatListScroller();
    if (list) list.scrollTop = 0;
    for (;;) {
      for (const row of listRows()) {
        const u = rowUnread(row);
        const chat = rowName(row);
        if (u.unread && chat && !isSelfRow(row) && !found.has(chatKey(chat))) found.set(chatKey(chat), { chat, count: u.count, group: rowLooksGroup(row) });
      }
      if (!list || list.scrollTop + list.clientHeight >= list.scrollHeight - 2) break;
      list.scrollTop += Math.max(100, list.clientHeight * 0.8);
      await wait(150);
    }
    if (list) list.scrollTop = 0;
    return [...found.values()];
  }

  /** Was a summary sent to his own chat in the last 2 minutes (by WhatsApp AI on another PC)? From his
   *  chat's row when it is in the list, else from the newest message in his own chat. */
  async function sentJustNow(): Promise<boolean> {
    const self = listRows().find(isSelfRow);
    if (self) {
      const p = rowPreview(self);
      const t = parseHhmm(p.time);
      if (!isSummaryPreview(p.text) || t === null) return false;
      const now = new Date();
      const ago = (now.getHours() * 60 + now.getMinutes() - t + 1440) % 1440;
      return ago <= 2;
    }
    await openSelf();
    const newest = rows().at(-1);
    const m = newest ? rowMessages([newest])[0] : undefined;
    return !!m && sentWithin(m, new Date(), 2);
  }

  /** Scroll the open chat up until its bookmark or WhatsApp's unread line is loaded, or enough messages are. */
  async function loadBack(bookmark: string | undefined, count: number): Promise<void> {
    for (let i = 0; i < 20; i++) {
      const all = rows();
      if ((bookmark && all.some((r) => r.dataset.id === bookmark)) || unreadDivider() || all.length >= Math.min(count, CAP)) return;
      const scroller = messageScroller();
      if (!scroller) return;
      scroller.scrollTop = 0;
      if (!(await until(() => rows().length > all.length, 2000))) return;
    }
  }

  /** Mark a chat the run read as unread again, and check it shows so. */
  async function markUnreadAgain(chat: string, row: HTMLElement): Promise<boolean> {
    const again = (await findRow(named(chat))) ?? row;
    if (!(await markUnreadViaMenu(again))) return false;
    return until(() => rowUnread(listRows().find(named(chat)) ?? again).unread, 1500);
  }

  /** Read the open chat's new messages: after its bookmark or WhatsApp's unread line, whichever is newer. */
  async function readNew(bookmark: string | undefined, count: number): Promise<{ chat: Omit<SumChat, "chat">; read: boolean }> {
    await loadBack(bookmark, count);
    const all = rows();
    const marks = [all.find((r) => bookmark && r.dataset.id === bookmark), unreadDivider()].filter((e): e is HTMLElement => !!e);
    const newest = marks.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? 1 : -1))[0];
    const fresh = newest ? rowsAfter(newest) : all.slice(-count);
    // without either mark, WhatsApp's count says how many there were, loaded or not
    const { picked, skipped } = pickUnread(fresh, newest ? null : count, CAP);
    const me = d.myName();
    const messages = rowMessages(picked).map((m, i) => ({
      id: m.id ?? "",
      from: m.from,
      me: m.me,
      time: m.time,
      text: m.text,
      forMe: mentionsMe(picked[i], me) || repliesToMe(picked[i]),
    }));
    const isGroup = isGroupChat();
    // a person's 2 messages before the new ones: context for the AI (people only, Kenny 21 Dec 2026)
    const at = picked.length ? all.indexOf(picked[0]) : -1;
    const earlier = isGroup || at <= 0 ? [] : rowMessages(all.slice(Math.max(0, at - 2), at)).map((m) => ({ id: m.id ?? "", from: m.from, me: m.me, time: m.time, text: m.text, forMe: false }));
    return {
      read: messages.length > 0,
      chat: { isGroup, phone: isGroup ? "" : chatPhone(), count: messages.length, skipped, messages, ...(earlier.length ? { earlier } : {}), lastId: messages.at(-1)?.id ?? "" },
    };
  }

  /** Open his own chat from New chat › Message yourself (it may be archived or missing from the chat
   *  list; its top bar then says "Message yourself"). */
  async function openSelf(): Promise<string> {
    if (isSelfChatOpen()) return chatName();
    const button = newChatButton();
    if (!button) throw new Error("Couldn't find New chat, to open your own chat.");
    button.click();
    if (!(await until(() => !!messageYourselfEntry(), 3000))) throw new Error("Couldn't find Message yourself under New chat.");
    openRow(messageYourselfEntry()!);
    if (!(await until(isSelfChatOpen, 5000))) throw new Error("Couldn't open your own chat (Message yourself).");
    await wait(400);
    return chatName();
  }

  async function sendToSelf(parts: string[]): Promise<void> {
    const name = await openSelf();
    for (const part of parts) {
      // only ever into his own chat: its top bar must say "Message yourself" (or "… (You)")
      if (!isSelfChatOpen() || chatKey(chatName()) !== chatKey(name)) throw new Error("Your own chat isn't the open one, so the summary wasn't sent.");
      const box = composer();
      if (!box) throw new Error("Couldn't find the message box in your own chat.");
      if (composerText(box).trim()) throw new Error("Your own chat has a message in its box, so the summary wasn't sent.");
      const before = newestRow()?.id ?? "";
      if (!(await setComposerText(box, part)) || flat(composerText(box)) !== flat(part)) throw new Error("Couldn't put the summary in the message box.");
      const send = sendButton();
      if (!send) throw new Error("Couldn't find the send button.");
      send.click();
      if (!(await until(() => newestRow()?.id !== before && !!newestRow()?.me, 10_000))) throw new Error("The summary didn't send.");
    }
    // mark it unread so the summary shows on his phone (an archived chat isn't in the list: left as it is)
    const row = await findRow(isSelfRow);
    if (row) await markUnreadViaMenu(row);
  }

  async function runOnce(o: SummaryStart, startedAt: number): Promise<SummaryOutcome> {
    if (unreadFilterOn()) {
      allFilterButton()?.click();
      await wait(300);
    }
    if (!o.manual && (await sentJustNow())) return { sent: false, chats: 0, error: "Sent from another PC" };
    const found = await unreadChats();
    checkStop();
    const stillUnread = found.filter((c) => c.count === 0).map((c) => c.chat);
    // people first, then groups (as far as the chat list shows which is which)
    const todo = [...found.filter((c) => c.count > 0 && !c.group), ...found.filter((c) => c.count > 0 && c.group)];
    const chats: SumChat[] = [];
    const done: { ms: number; count: number }[] = [];
    // a chat that goes wrong is skipped and named at the end of the summary; the run carries on
    const couldntRead: string[] = [];
    const leftRead: string[] = [];
    let unmarkedInARow = 0;
    for (const [i, c] of todo.entries()) {
      checkStop();
      step(`Reading chats: ${i + 1} of ${todo.length}`, i / (todo.length + 1), estimateLeftMs(done, todo.slice(i).map((x) => x.count)));
      const t0 = Date.now();
      const row = await findRow(named(c.chat));
      // he read it on his phone meanwhile: leave it alone
      if (!row || !rowUnread(row).unread) continue;
      await d.call(CH.sumOpened, c.chat);
      let opened = false;
      try {
        if (!(await open(row, c.chat))) throw new Error("not opened");
        opened = true;
        const r = await readNew(o.bookmarks[chatKey(c.chat)], c.count);
        // a person's number, for the wa.me link: looked up once, then remembered (Kenny, 21 Dec 2026)
        if (r.read && !r.chat.isGroup && !r.chat.phone) {
          const key = chatKey(c.chat);
          if (!(key in o.phones) && !(key in phonesFound)) phonesFound[key] = await lookUpPhone();
          r.chat.phone = o.phones[key] || phonesFound[key] || "";
        }
        if (await markUnreadAgain(c.chat, row)) {
          readInRun.add(chatKey(c.chat));
          unmarkedInARow = 0;
        } else {
          leftRead.push(c.chat);
          unmarkedInARow++;
        }
        if (r.read) chats.push({ chat: c.chat, ...r.chat });
      } catch (e) {
        if (e instanceof Stopped) throw e;
        (opened ? leftRead : couldntRead).push(c.chat);
      }
      await d.call(CH.sumOpened, null);
      done.push({ ms: Date.now() - t0, count: c.count });
      // three in a row that stay read: marking unread is broken here, so stop opening chats
      if (unmarkedInARow >= 3) {
        couldntRead.push(...todo.slice(i + 1).map((x) => x.chat));
        break;
      }
    }
    const problems = [couldntRead.length && `couldn't read ${couldntRead.join(", ")}`, leftRead.length && `couldn't mark ${leftRead.join(", ")} unread again`]
      .filter((x): x is string => !!x)
      .join("; ");
    if (!chats.length) return { sent: false, chats: 0, ...(problems ? { error: `Nothing to send: ${problems}.` } : {}) };
    checkStop();
    step("Writing the summary…", todo.length / (todo.length + 1), null);
    cover?.querySelector(".waai-summary-left")?.replaceChildren();
    // Stop ends the wait at once (every chat is unread again by now); a late answer is dropped
    const w = await Promise.race([d.call<string[]>(CH.sumWrite, { chats, stillUnread, startedAt, couldntRead, leftRead }), stopSignal]);
    if (!w) throw new Stopped();
    if (!w.ok) throw new Error(w.error);
    checkStop();
    // his own chat may not be drawn while the list shows only unread chats
    allFilterButton()?.click();
    await wait(300);
    step("Sending it to you…");
    await sendToSelf(w.value);
    return { sent: true, chats: chats.length, bookmarks: Object.fromEntries(chats.map((c) => [chatKey(c.chat), c.lastId])), ...(problems ? { problems } : {}) };
  }

  async function start(o: SummaryStart) {
    if (running) return;
    running = true;
    stopRequested = false;
    stopSignal = new Promise((r) => (fireStop = () => r(null)));
    readInRun.clear();
    phonesFound = {};
    closeDialog();
    warnEl?.remove();
    const startedAt = Date.now();
    // the chat-list name of the open chat (a community's group shows the community's name second)
    const openRowNow = listRows().find((r) => isChatOpen(rowName(r)));
    const back = (openRowNow && rowName(openRowNow)) || chatName();
    const chipWasOn = unreadFilterOn();
    showCover();
    let outcome: SummaryOutcome;
    try {
      outcome = await runOnce(o, startedAt);
    } catch (e) {
      outcome = { sent: false, chats: 0, error: e instanceof Stopped ? "Stopped" : e instanceof Error ? e.message : String(e) };
    }
    // numbers looked up are kept whatever happened to the run
    if (Object.keys(phonesFound).length) outcome = { ...outcome, phones: phonesFound };
    try {
      allFilterButton()?.click();
      await wait(300);
      if (back && !isChatOpen(back)) {
        const row = await findRow(named(back));
        // opening it again reads it: if this run read it, mark it unread once more
        if (row && (await open(row, back)) && readInRun.has(chatKey(back))) await markUnreadViaMenu((await findRow(named(back))) ?? row);
      }
      if (chipWasOn) unreadFilterButton()?.click();
    } finally {
      hideCover();
      running = false;
      await d.call(CH.sumFinish, outcome);
    }
    if (outcome.error && !QUIET.has(outcome.error)) d.showStatus(`AI summary: ${outcome.error}`, "error");
    else if (outcome.sent && outcome.problems) d.showStatus(`AI summary of ${outcome.chats} ${outcome.chats === 1 ? "chat" : "chats"} sent, but it ${outcome.problems}.`, "error");
    else if (outcome.sent) d.showStatus(`AI summary of ${outcome.chats} ${outcome.chats === 1 ? "chat" : "chats"} sent to your own chat.`, "ok");
  }

  return { openDialog: () => void openDialog(), start: (o: SummaryStart) => start(o), warn };
}
