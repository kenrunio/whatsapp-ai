// Everything that knows WhatsApp Web's page structure. WhatsApp's class names are minified and
// change, so this leans on what has stayed put for years: #main for the open chat, the message
// rows' data-id, .message-in / .message-out, the .copyable-text block with data-pre-plain-text
// ("[14:05, 23/10/2026] Dan Amir: "), span.selectable-text for the text, and the contenteditable
// message box in the chat's footer with the send button after it; a reply's quoted message (a
// clickable box, span.quoted-mention) inside the reply's block, before its text; in the chat list (#pane-side), each [role=row]'s name in its
// first span[title] and, on pinned chats, an svg titled "ic-push-pin"; for the AI summary, a row's
// unread badge (aria-label "5 unread messages", or "Unread" / "Marked as unread" for the dot), its
// last message in its second span[title] and its time, the "All" / "Unread" filter chips above the
// list, "Mark as unread" in a row's right-click menu, his own chat named "<name> (You)", the
// "3 unread messages" line above a chat's first unread message, and a person's phone number in the
// message ids ("…972501234567@c.us…"; "@lid" ids hide it). When WhatsApp changes, this is the file
// to fix.
//
// Each lookup lists WhatsApp's usual selector first, then plainer ones that still match after a
// small change (an id, class or attribute renamed), so the features keep working until this file
// is updated. The plainer ones read less (no sender or time without data-pre-plain-text).

import type { ChatContext, ChatMessage } from "../shared/ipc";
import { sameChat } from "../shared/notify";
import { chatKey } from "../shared/summary";

export const SEL = {
  composer: ['footer div[contenteditable="true"]', '[contenteditable="true"][role="textbox"]', '[contenteditable="true"]'],
  row: ["div[data-id]", "[data-id]"],
  block: [".copyable-text[data-pre-plain-text]", "[data-pre-plain-text]", ".copyable-text", ".message-in, .message-out"],
  text: ["span.selectable-text", ".selectable-text", 'span[dir="ltr"], span[dir="rtl"], span[dir="auto"]'],
};

/** The first of `sels` that matches inside `root`. */
function pick(root: ParentNode, sels: string[]): HTMLElement | null {
  for (const s of sels) {
    const e = root.querySelector<HTMLElement>(s);
    if (e) return e;
  }
  return null;
}

/**
 * The first of `sels` that matches inside any of `roots`. Chosen once for the whole chat, so a
 * plainer selector never stands in for one message the usual one simply doesn't fit (a photo).
 */
const working = (roots: Element[], sels: string[]) => sels.find((s) => roots.some((r) => r.querySelector(s)));

function pickAll(root: ParentNode, sels: string[]): HTMLElement[] {
  for (const s of sels) {
    const all = root.querySelectorAll<HTMLElement>(s);
    if (all.length) return [...all];
  }
  return [];
}

/** Visible text of a node, with emoji images as their characters. */
export function textOf(node: Node): string {
  let s = "";
  node.childNodes.forEach((n) => {
    if (n.nodeType === Node.TEXT_NODE) s += n.textContent ?? "";
    else if (n instanceof HTMLImageElement) s += n.alt || n.dataset.plainText || "";
    else if (n instanceof HTMLBRElement) s += "\n";
    else if (n instanceof HTMLElement && !n.classList.contains("waai")) s += textOf(n);
  });
  return s;
}

/** The open chat: #main, or else the pane that holds both a message box's footer and a top bar. */
export function mainPanel(): HTMLElement | null {
  const main = document.getElementById("main");
  if (main) return main;
  for (const f of document.querySelectorAll("footer")) {
    if (!f.querySelector('[contenteditable="true"]')) continue;
    for (let p = f.parentElement; p && p !== document.body; p = p.parentElement) if (p.querySelector("header")) return p;
  }
  return null;
}

/** The chat's top bar. */
export const chatHeader = () => mainPanel()?.querySelector<HTMLElement>("header") ?? null;

/** The message box. */
export function composer(): HTMLElement | null {
  const main = mainPanel();
  return main ? pick(main, SEL.composer) : null;
}

/** The open chat's name. */
export function chatName(): string {
  const h = chatHeader();
  if (!h) return "";
  for (const s of h.querySelectorAll<HTMLElement>('span[dir="auto"]')) {
    const t = (s.title || s.textContent || "").trim();
    if (t) return t;
  }
  return "";
}

export interface MessageEl {
  row: HTMLElement;
  id: string;
  me: boolean;
  /** the element holding the text */
  textEl: HTMLElement;
  /** the .copyable-text block (translations go after it) */
  block: HTMLElement;
  text: string;
  from: string;
  time: string;
}

/** "[14:05, 23/10/2026] Dan Amir: " → time and sender. */
export function parsePrePlain(s: string): { time: string; from: string } {
  const m = /^\[([^\]]*)\]\s*(.*?):?\s*$/.exec(s);
  return m ? { time: m[1].trim(), from: m[2].trim() } : { time: "", from: "" };
}

/** A reply's quoted message: inside the reply's block, before the reply's own text. */
const QUOTE = '.quoted-mention, [aria-label*="quoted" i], [role="button"]';

/** The block's own text, not that of a message it quotes (a reply quoting a photo has none). */
function ownText(block: HTMLElement, sel: string): HTMLElement | null {
  return [...block.querySelectorAll<HTMLElement>(sel)].find((e) => {
    const q = e.closest(QUOTE);
    return !(q && q !== block && block.contains(q));
  }) ?? null;
}

/**
 * Only the user's own messages carry a delivery tick or clock (an svg titled "wds-ic-read",
 * "wds-ic-msg-time"…, or data-icon "msg-dblcheck"…) and, on the first of a run, the outgoing
 * bubble's tail ("tail-out"). Older WhatsApp said so in the row's id (true_…) and class
 * (.message-out).
 */
const OUT_ICON = /(^|[-_])(read|delivered|sent|pending|msg-time|msg-check|msg-dblcheck|tail-out)$/i;

function isMine(row: HTMLElement): boolean {
  if ((row.dataset.id ?? "").startsWith("true_") || row.querySelector(".message-out")) return true;
  if ((row.dataset.id ?? "").startsWith("false_") || row.querySelector(".message-in")) return false;
  const names = [...row.querySelectorAll("svg title")].map((t) => t.textContent ?? "").concat([...row.querySelectorAll("[data-icon]")].map((e) => e.getAttribute("data-icon") ?? ""));
  if (names.some((n) => OUT_ICON.test(n.trim()))) return true;
  // no tick (a message from them, or one WhatsApp drew without): the user's own sit on the far side
  const main = mainPanel();
  const bubble = row.querySelector("[data-pre-plain-text], .selectable-text")?.getBoundingClientRect();
  const m = main?.getBoundingClientRect();
  if (!bubble?.width || !m?.width) return false;
  const right = bubble.left + bubble.width / 2 > m.left + m.width / 2;
  return getComputedStyle(main!).direction === "rtl" ? !right : right;
}

export function messageOf(row: HTMLElement, blockSel = SEL.block[0], textSel = SEL.text[0]): MessageEl | null {
  const block = row.querySelector<HTMLElement>(blockSel);
  if (!block) return null;
  const textEl = ownText(block, textSel);
  if (!textEl) return null;
  const id = row.dataset.id ?? "";
  const me = isMine(row);
  const { time, from } = parsePrePlain(block.dataset.prePlainText ?? "");
  return { row, id, me, textEl, block, text: textOf(textEl).trim(), from, time };
}

export function messages(): MessageEl[] {
  const rs = rows();
  const blockSel = working(rs, SEL.block);
  if (!blockSel) return [];
  const textSel = working(rs.map((r) => r.querySelector(blockSel)).filter((b): b is Element => !!b), SEL.text);
  if (!textSel) return [];
  return rs.map((r) => messageOf(r, blockSel, textSel)).filter((m): m is MessageEl => !!m && !!m.text);
}

/** The message rows of the open chat (text or not). */
export function rows(): HTMLElement[] {
  const main = mainPanel();
  return main ? pickAll(main, SEL.row) : [];
}

// ---- older messages ------------------------------------------------------------------------------
// WhatsApp loads older messages when its message list is scrolled to the top, as far back as this
// computer has them: then it says "Use WhatsApp on your phone to see older messages." (Some versions
// offer "Click here to get older messages from your phone" instead, which fetches more.)

/** The open chat's scrolling message list. */
export function messageScroller(): HTMLElement | null {
  for (let e = rows()[0]?.parentElement ?? null; e && e !== document.body; e = e.parentElement) {
    if (e.scrollHeight > e.clientHeight && /auto|scroll/.test(getComputedStyle(e).overflowY)) return e;
  }
  return mainPanel()?.querySelector<HTMLElement>('[role="application"]') ?? null;
}

/**
 * WhatsApp's notice at the top of the messages, when it shows: `fetch` when clicking it gets older
 * messages from the phone ("Click here to get…"), else it marks the end of what this computer has
 * ("Use WhatsApp on your phone to see older messages").
 */
export function olderMessagesNotice(): { el: HTMLElement; fetch: boolean } | null {
  const el = olderMessagesEl();
  return el ? { el, fetch: /\b(click|tap|get)\b/i.test(el.textContent ?? "") } : null;
}

function olderMessagesEl(): HTMLElement | null {
  const main = mainPanel();
  if (!main) return null;
  // never a message (or a row of messages) that happens to say it
  const MSG = ".message-in, .message-out, [data-pre-plain-text]";
  const said = (e: Element) => /older messages/i.test(e.textContent ?? "") && !e.closest(MSG) && !e.querySelector(MSG);
  const button = [...main.querySelectorAll<HTMLElement>('button, [role="button"]')].find(said);
  if (button) return button;
  if (!/older messages/i.test(main.textContent ?? "")) return null;
  // the innermost element that says it
  return [...main.querySelectorAll<HTMLElement>("div, span")].reverse().find((e) => said(e) && ![...e.children].some(said)) ?? null;
}

/** The time stamps ("14:05, 23/10/2026") of the open chat's messages, oldest first. */
export const messageTimes = () =>
  rows()
    .map((r) => parsePrePlain(r.querySelector<HTMLElement>("[data-pre-plain-text]")?.dataset.prePlainText ?? "").time)
    .filter(Boolean);

/**
 * Does WhatsApp write dates day first (23/10/2026) or month first (10/23/2026)? A number over 12
 * settles it; otherwise the computer's own date format does, which WhatsApp follows.
 */
export function dayFirst(times: string[], locale?: string): boolean {
  for (const t of times) {
    const m = DATE.exec(t);
    if (m && m[1].length < 4 && +m[1] > 12) return true;
    if (m && m[1].length < 4 && +m[2] > 12) return false;
  }
  const parts = new Intl.DateTimeFormat(locale).formatToParts(new Date(2000, 10, 22)).map((p) => p.type);
  return parts.indexOf("day") < parts.indexOf("month");
}

const DATE = /(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})/;

/** The date in a message's time stamp; null if it has none. */
export function dateOf(time: string, isDayFirst: boolean): Date | null {
  const m = DATE.exec(time);
  if (!m) return null;
  const [a, b, c] = [+m[1], +m[2], +m[3]];
  const [y, mo, d] = m[1].length === 4 ? [a, b, c] : isDayFirst ? [c, b, a] : [c, a, b];
  const date = new Date(y < 100 ? 2000 + y : y, mo - 1, d);
  return date.getMonth() === mo - 1 && date.getDate() === d ? date : null;
}

const labelOf = (b: Element) =>
  `${b.getAttribute("aria-label") ?? ""} ${(b as HTMLElement).title ?? ""} ${b.querySelector("[data-icon]")?.getAttribute("data-icon") ?? ""}`;

/** The icon buttons on the right of the chat's top bar (video, call, search, menu…), left to right. */
export function headerIcons(header: HTMLElement): HTMLElement[] {
  const hr = header.getBoundingClientRect();
  return [...header.querySelectorAll<HTMLElement>('button, [role="button"]')]
    .filter((b) => !b.closest("#waai-bar") && b.querySelector("svg, [data-icon]"))
    .filter((b) => {
      const r = b.getBoundingClientRect();
      // laid out (not in tests): small, and in the right half — not the chat's title area
      return hr.width === 0 || (r.width > 0 && r.width <= 72 && r.left > hr.left + hr.width / 2);
    })
    .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
}

/**
 * Where our buttons go: just before WhatsApp's video-call button in the chat's top bar — or, in
 * chats without one (some groups), before the leftmost of its icons — as a sibling of that
 * button's own wrapper.
 */
export function headerSlot(): { header: HTMLElement; parent: HTMLElement; before: Node | null } | null {
  const header = chatHeader();
  if (!header) return null;
  const icons = headerIcons(header);
  const anchor = icons.find((b) => /video/i.test(labelOf(b))) ?? icons[0];
  if (!anchor) return { header, parent: header, before: null };
  // climb out of wrappers that hold only this button, so we sit in the row of icons
  let el: HTMLElement = anchor;
  while (el.parentElement && el.parentElement !== header && el.parentElement.childElementCount === 1) el = el.parentElement;
  return { header, parent: el.parentElement ?? header, before: el };
}

/** Is this click on the ⋮ menu button of the chat's top bar? */
export function isHeaderMenuButton(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const header = chatHeader();
  const b = target.closest<HTMLElement>('button, [role="button"]');
  if (!header || !b || !header.contains(b) || b.closest("#waai-bar")) return false;
  if (/menu|more/i.test(labelOf(b))) return true;
  const icons = headerIcons(header);
  return icons[icons.length - 1] === b;
}

/** The items of the drop-down menu that is open now (WhatsApp draws it outside the header). */
export function openMenuItems(): HTMLElement[] {
  // WhatsApp's dropdown items count wherever it draws them (the main menu may sit in the chat-list panel);
  // a plain list item only outside it (the chat list is made of those)
  const dropdown = '[role="menu"] [role="menuitem"], li[data-animate-dropdown-item]';
  const items = [...document.querySelectorAll<HTMLElement>(`${dropdown}, [role="application"] li`)];
  const header = chatHeader();
  return items.filter(
    (li) =>
      !header?.contains(li) &&
      !li.closest(".waai, [data-id], .message-in, .message-out, #pane-side") &&
      (li.matches(dropdown) || !li.closest("#side")) &&
      li.getClientRects().length > 0,
  );
}

// ---- the chat list -------------------------------------------------------------------------------

const CHAT_LIST = ["#pane-side", '[aria-label="Chat list"]'];
const CHAT_ROW = '[role="listitem"], [role="row"]';

/** A chat-list row's chat name: its first span with a title (the last message's comes after it). */
export const rowName = (row: Element) => row.querySelector<HTMLElement>("span[title]")?.title.trim() ?? "";

/** The chat-list row a click or right-click landed on. */
export function chatRowAt(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const list = pick(document, CHAT_LIST);
  const row = target.closest<HTMLElement>(CHAT_ROW);
  return list && row && list.contains(row) ? row : null;
}

/** A pinned row shows a pin icon: an svg titled "ic-push-pin" (older WhatsApp: data-icon="pinned…"). */
const hasPin = (row: Element) =>
  !!row.querySelector('[data-icon*="pin" i]') || [...row.querySelectorAll("svg title")].some((t) => /(^|[-_\s])pin(ned)?\d*($|[-_\s])/i.test(t.textContent ?? ""));

/** Is this chat pinned? null: its row isn't drawn (WhatsApp draws only the rows on screen). */
export function isPinnedChat(name: string): boolean | null {
  const list = pick(document, CHAT_LIST);
  const row = list && [...list.querySelectorAll<HTMLElement>(CHAT_ROW)].find((r) => sameChat(rowName(r), name));
  return row ? hasPin(row) : null;
}

/** A group: its top bar has "Group video call" (message ids no longer say @g.us), or an old-style group id. */
export function isGroupChat(): boolean {
  const header = chatHeader();
  if (header && [...header.querySelectorAll('button, [role="button"]')].some((b) => /group/i.test(labelOf(b)))) return true;
  return rows().some((r) => (r.dataset.id ?? "").includes("@g.us"));
}

/** The chat as the AI reads it: the last messages on screen, oldest first. */
export function chatContext(max = 40): ChatContext {
  const list: ChatMessage[] = messages()
    .slice(-max)
    .map((m) => ({ from: m.from, me: m.me, time: m.time, text: m.text }));
  return { chat: chatName(), isGroup: isGroupChat(), messages: list };
}

// ---- AI conversation ------------------------------------------------------------------------------


/** The open chat's message rows (text or not), oldest first: each one's id, and whether it is the user's. */
export const rowInfos = () => rows().map((r) => ({ id: r.dataset.id ?? "", me: isMine(r) }));

/** The open chat's newest message row. */
export const newestRow = () => rowInfos().at(-1) ?? null;

/** A message without text, as the AI reads it. */
function placeholder(row: HTMLElement): string {
  if (row.querySelector('audio, [data-icon*="audio" i], [data-icon*="ptt" i], [aria-label*="voice" i]')) return "[voice message]";
  if (row.querySelector('video, [data-icon*="video" i]')) return "[video]";
  if (row.querySelector('[data-icon*="document" i], [data-icon*="doc-" i]')) return "[file]";
  if (row.querySelector("img:not([data-plain-text])")) return "[photo]";
  return "[message]";
}

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/**
 * The chat as an AI conversation reads it: every message row on screen (one without text as
 * "[photo]" etc.), oldest first, with its id and date; those dated before `since` left out — and
 * those without a readable date kept, rather than none.
 */
export function conversationContext(since: Date | null): ChatContext {
  const cut = since ? ymd(since) : "";
  return { chat: chatName(), isGroup: isGroupChat(), messages: rowMessages(rows()).filter((m) => !m.date || m.date >= cut) };
}

/** Message rows as the AI reads them (one without text as "[photo]" etc.), with id and date. */
export function rowMessages(rs: HTMLElement[]): ChatMessage[] {
  const all = rows();
  const blockSel = working(all, SEL.block) ?? SEL.block[0];
  const textSel = working(all.map((r) => r.querySelector(blockSel)).filter((b): b is Element => !!b), SEL.text) ?? SEL.text[0];
  const first = dayFirst(messageTimes());
  return rs.map((r) => {
    const m = messageOf(r, blockSel, textSel);
    const { time, from } = m ?? parsePrePlain(r.querySelector<HTMLElement>("[data-pre-plain-text]")?.dataset.prePlainText ?? "");
    const d = dateOf(time, first);
    return { id: r.dataset.id ?? "", from, me: isMine(r), time, ...(d ? { date: ymd(d) } : {}), text: m?.text || placeholder(r) };
  });
}

/** The user is using the window elsewhere: typing in another field, or a menu is open. */
export function focusElsewhere(): boolean {
  const a = document.activeElement as HTMLElement | null;
  const box = composer();
  const editable = !!a && (a.isContentEditable || a.getAttribute("contenteditable") === "true" || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName));
  if (editable && a !== box && !box?.contains(a)) return true;
  return openMenuItems().length > 0;
}

// ---- the message box ------------------------------------------------------------------------------

/** The message box's text, one line per paragraph. */
export function composerText(el: HTMLElement): string {
  const ps = el.querySelectorAll("p");
  // an empty line is <p><br></p>: that <br> is not a line break of its own
  if (ps.length) return [...ps].map((p) => textOf(p).replace(/\n$/, "")).join("\n");
  return el.innerText;
}

const settle = () => new Promise((r) => setTimeout(r, 30));

/**
 * Select the whole message box, then wait: Lexical hears of the new selection only from the
 * "selectionchange" event that follows, and a paste before that lands at the old cursor, beside
 * the old text instead of over it.
 */
async function selectAll(el: HTMLElement) {
  el.focus();
  document.execCommand("selectAll", false);
  await settle();
}

/**
 * Replace the message box's text the way a user would: select all, then paste. WhatsApp's editor
 * (Lexical) handles the paste itself, so its own state stays right; insertText is the fallback.
 */
export async function setComposerText(el: HTMLElement, text: string): Promise<boolean> {
  await selectAll(el);
  if (!text) {
    document.execCommand("delete", false);
    await settle();
    return composerText(el).trim() === "";
  }
  const dt = new DataTransfer();
  dt.setData("text/plain", text);
  el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  await settle();
  if (norm(composerText(el)) === norm(text)) return true;
  await selectAll(el);
  document.execCommand("insertText", false, text);
  await settle();
  return norm(composerText(el)) === norm(text);
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * Type `chunk` at the end of the message box, as a person typing would (an AI conversation types
 * its reply a few characters at a time). Nothing is typed — anywhere — unless the box has the
 * focus and the cursor is inside it.
 */
export function insertAtEnd(el: HTMLElement, chunk: string): boolean {
  el.focus();
  const sel = getSelection();
  if (!sel || (document.activeElement !== el && !el.contains(document.activeElement))) return false;
  const range = document.createRange();
  range.selectNodeContents(el.querySelector("p:last-of-type") ?? el);
  range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
  if (!sel.anchorNode || !el.contains(sel.anchorNode)) return false;
  return document.execCommand("insertText", false, chunk);
}

/** Where a message is written: the message box, or a picture's caption — not the chat list's search (in #side). */
export const isMessageField = (f: Element) => !f.closest("#side");

export const messageFields = () => [...document.querySelectorAll<HTMLElement>('[contenteditable="true"]')].filter(isMessageField);

/**
 * WhatsApp's send button (the message box's, or a picture preview's), when `target` is on it: its
 * label or icon says "send" — or else it is the button after the message box in the chat's footer.
 */
export function sendButtonAt(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const b = target.closest<HTMLElement>('button, [role="button"]');
  if (!b || b.closest(".waai")) return null;
  if (saysSend(b)) return b;
  const box = composer();
  return box && box.closest("footer")?.contains(b) && after(box, b) ? b : null;
}

/** The message box's send button (WhatsApp shows it while the box has text). */
export function sendButton(): HTMLElement | null {
  const box = composer();
  const buttons = [...(box?.closest("footer")?.querySelectorAll<HTMLElement>('button, [role="button"]') ?? [])];
  return buttons.find(saysSend) ?? buttons.find((b) => after(box!, b)) ?? null;
}

const saysSend = (b: HTMLElement) =>
  /^send$/i.test((b.getAttribute("aria-label") || b.title).trim()) ||
  !!b.querySelector('[data-icon*="send" i]') ||
  [...b.querySelectorAll("svg title")].some((t) => /(^|[-_\s])send($|[-_\s])/i.test(t.textContent ?? ""));

const after = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) && !a.contains(b);

/** Hand files to WhatsApp as if pasted (it opens its usual preview with a caption box); a drop on the chat is the fallback. */
export function attachFiles(files: File[]): boolean {
  const el = composer();
  const main = mainPanel();
  if (!el || !main || !files.length) return false;
  const dt = new DataTransfer();
  files.forEach((f) => dt.items.add(f));
  el.focus();
  const handled = !el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  if (handled) return true;
  const target = main.querySelector<HTMLElement>('[role="application"]') ?? main;
  for (const type of ["dragenter", "dragover", "drop"]) target.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
  return true;
}

// ---- AI summary: the chat list, unread marks and the unread part of a chat ------------------------

const DIR_MARKS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** The chat-list rows WhatsApp has drawn (only those near what is on screen). */
export function listRows(): HTMLElement[] {
  const list = pick(document, CHAT_LIST);
  return list ? [...list.querySelectorAll<HTMLElement>(CHAT_ROW)] : [];
}

/** What scrolls the chat list: the list itself, or the nearest parent that scrolls. */
export function chatListScroller(): HTMLElement | null {
  const list = pick(document, CHAT_LIST);
  for (let e: HTMLElement | null = list; e && e !== document.body; e = e.parentElement) if (e.scrollHeight > e.clientHeight + 1) return e;
  return list;
}

/** A filter chip above the chat list ("All", "Unread"…). */
function filterChip(name: RegExp): HTMLElement | null {
  const side = document.getElementById("side") ?? document.body;
  return [...side.querySelectorAll<HTMLElement>('[role="tab"], button')].find((b) => name.test((b.textContent ?? "").replace(DIR_MARKS, "").trim()) && !b.closest(CHAT_ROW)) ?? null;
}

export const unreadFilterButton = () => filterChip(/^unread\s*\d*$/i);
export const allFilterButton = () => filterChip(/^all$/i);

/** Whether a row shows unread, and its count (0 for the marked-unread dot). */
export function rowUnread(row: Element): { unread: boolean; count: number } {
  const labels = [...row.querySelectorAll("[aria-label]")].map((e) => e.getAttribute("aria-label") ?? "");
  const counted = labels.map((l) => /(\d+)\s+unread message/i.exec(l)).find(Boolean);
  if (counted) return { unread: true, count: Number(counted[1]) };
  return { unread: labels.some((l) => /\bunread\b/i.test(l)), count: 0 };
}

const ROW_TIME = /^(\d{1,2}:\d{2}(\s?[ap]m)?|yesterday|today|sunday|monday|tuesday|wednesday|thursday|friday|saturday|\d{1,2}[./]\d{1,2}[./]\d{2,4})$/i;

/** A row's last message (its second span[title]) and the time beside its name. */
export function rowPreview(row: Element): { text: string; time: string } {
  const text = row.querySelectorAll<HTMLElement>("span[title]")[1]?.title.trim() ?? "";
  const time = [...row.querySelectorAll<HTMLElement>("div, span")].find((e) => !e.children.length && ROW_TIME.test((e.textContent ?? "").trim()))?.textContent?.trim() ?? "";
  return { text, time };
}

/** His own chat: named "<his name> (You)", or "Message yourself" under it. */
export const isSelfName = (name: string) => /\s\(you\)$/i.test(name.replace(DIR_MARKS, "").trim());
export const isSelfRow = (row: Element) => isSelfName(rowName(row));
/** His own chat's top bar: "Message yourself" (as WhatsApp shows it, opened from New chat) or "… (You)". */
/** Is his own chat the open one? Its top bar has a line "Message yourself" or "… (You)" (the first line is his name). */
export const isSelfChatOpen = () =>
  [...(chatHeader()?.querySelectorAll<HTMLElement>("span") ?? [])].some((s) => isSelfHeader(s.title || s.textContent || ""));
export const isSelfHeader = (name: string) => isSelfName(name) || /^message yourself$/i.test(name.replace(DIR_MARKS, "").trim());

/** The top bar's first lines: the chat's name, then (for a community's group) the community's. */
const headerLines = () =>
  [...(chatHeader()?.querySelectorAll<HTMLElement>('span[dir="auto"]') ?? [])].map((s) => (s.title || s.textContent || "").trim()).filter(Boolean);

/** Is this chat (a chat-list name) the open one? A community's row opens its group, whose top bar
 *  names the group first and the community second. */
export const isChatOpen = (name: string) => headerLines().slice(0, 2).some((l) => chatKey(l) === chatKey(name));

/** The chat's ⋮ menu button, in its top bar (its first item is "Contact info"). */
export const chatMenuButton = () =>
  chatHeader()?.querySelector<HTMLElement>('[aria-label="Menu"], [title="Menu"], [data-icon="menu"]')?.closest<HTMLElement>("button, [role=button]") ?? null;

const shownLeaves = () =>
  [...document.querySelectorAll<HTMLElement>("span, div, h1, h2, h3")].filter((e) => !e.children.length && e.getBoundingClientRect().height > 0);

/** Is a person's contact info panel open ("Contact info", or "Business info" for a business)? */
export const contactInfoOpen = () => shownLeaves().some((e) => /^(contact|business) info$/i.test((e.textContent ?? "").replace(DIR_MARKS, "").trim()));

/** The phone number in the open contact info panel, as digits; "" when it shows none. The panel is
 *  outside the chat and the chat list, whose numbers are someone else's. */
export function contactInfoPhone(): string {
  if (!contactInfoOpen()) return "";
  for (const e of shownLeaves()) {
    if (e.closest("#main, #pane-side") || !e.closest(".selectable-text, .copyable-text")) continue;
    const t = (e.textContent ?? "").replace(DIR_MARKS, "").trim();
    const digits = t.replace(/\D/g, "");
    if (/^\+[\d\s().-]+$/.test(t) && digits.length >= 7 && digits.length <= 15) return digits;
  }
  return "";
}

/** Does a row look like a group's? Its preview starts with the sender ("Dan:"), which a person's never
 *  does; a group whose last message is his own shows none, so this is a guess for ordering only. */
export const rowLooksGroup = (row: Element) =>
  [...row.querySelectorAll("span")].some((s) => !s.children.length && /^[^:]{1,40}:$/.test((s.textContent ?? "").replace(DIR_MARKS, "").trim()));

/** The chat list's "New chat" button. */
export function newChatButton(): HTMLElement | null {
  const icon = document.querySelector<HTMLElement>('[aria-label="New chat"], [title="New chat"], [data-icon="new-chat-outline"]');
  return icon?.closest<HTMLElement>('button, [role="button"]') ?? icon;
}

/** A chat-list row whose name is exactly this (the first, if WhatsApp shows more than one). */
export function rowNamed(name: string): HTMLElement | null {
  const want = name.replace(DIR_MARKS, "").trim();
  return listRows().find((r) => rowName(r).replace(DIR_MARKS, "").trim() === want) ?? null;
}

/** "Message yourself" in the New chat panel: how his own chat opens when it isn't in the chat list. */
export function messageYourselfEntry(): HTMLElement | null {
  const label = [...document.querySelectorAll<HTMLElement>("span, div")].find((e) => !e.children.length && /^message yourself$/i.test((e.textContent ?? "").replace(DIR_MARKS, "").trim()));
  return label?.closest<HTMLElement>('[role="button"], [role="listitem"], [role="row"], [tabindex]') ?? label ?? null;
}

/** Opens a row's chat, with the mouse events WhatsApp listens for. */
export function openRow(row: HTMLElement): void {
  // on the real WhatsApp only a press on the name opens the chat (seen 2026-12-20); on the cell it does nothing
  const target = row.querySelector<HTMLElement>("span[title]") ?? row.querySelector<HTMLElement>("span") ?? row;
  const r = target.getBoundingClientRect();
  const at = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
  for (const type of ["mousedown", "mouseup", "click"]) target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...at }));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** WhatsApp's left rail (Chats, Calls, Status, …, a rule, Meta AI): each button carries data-navbar-item and
 *  sits in its own item (div > span > div > button; a role="status" badge may follow the button), the items
 *  side by side in the rail (read from the real one, 22 December 2026). Where a button of ours goes: before
 *  Meta AI's item (null: at the rail's end), shaped like `template`, the last ordinary (svg) button before
 *  that which isn't the open tab. Null when there is no rail. */
export function railSpot(): { rail: HTMLElement; before: HTMLElement | null; template: HTMLElement } | null {
  const buttons = [...document.querySelectorAll<HTMLElement>("button[data-navbar-item]")];
  if (buttons.length < 2) return null;
  // a button's item: its ancestor that sits beside the other buttons' items
  const itemOf = (b: HTMLElement) => {
    let el: HTMLElement = b;
    while (el.parentElement && el.parentElement.querySelectorAll("button[data-navbar-item]").length < 2) el = el.parentElement;
    return el.parentElement ? el : null;
  };
  const first = itemOf(buttons[0]);
  const rail = first?.parentElement;
  if (!first || !rail) return null;
  const items = buttons.map(itemOf).filter((i): i is HTMLElement => !!i && i.parentElement === rail && !i.dataset.waai);
  const metaAi = items.find((i) => /^meta ai$/i.test(i.querySelector("button[data-navbar-item]")?.getAttribute("aria-label") ?? "")) ?? null;
  const ordinary = (metaAi ? items.slice(0, items.indexOf(metaAi)) : items).filter((i) => i.querySelector("button[data-navbar-item] svg"));
  const template = [...ordinary].reverse().find((i) => i.querySelector("button[data-navbar-item]")?.getAttribute("aria-pressed") !== "true") ?? ordinary.at(-1);
  if (!template) return null;
  return { rail, before: metaAi, template };
}

/** A menu item's label, without its icon's hidden title ("mark as unread" in an svg <title>). */
export const menuItemLabel = (li: Element) => textOf(li).replace(DIR_MARKS, "").trim();

/** WhatsApp's main menu (the ⋮ above the chat list) is the one ending with Log out: its item, or null. */
export const logOutItem = (items: HTMLElement[]) => items.find((li) => /^log ?out$/i.test(menuItemLabel(li))) ?? null;

/** "Mark as unread" from a row's right-click menu; false (menu closed) if it isn't there. */
export async function markUnreadViaMenu(row: HTMLElement, timeoutMs = 2000): Promise<boolean> {
  // like opening, the real WhatsApp answers a right-click on the chat's name, not on the row (seen 2026-12-20)
  const target = row.querySelector<HTMLElement>("span[title]") ?? row;
  const r = target.getBoundingClientRect();
  target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
  for (const end = Date.now() + timeoutMs; Date.now() < end; await sleep(50)) {
    const item = openMenuItems().find((li) => /^mark as unread$/i.test(menuItemLabel(li)));
    if (item) {
      item.click();
      return true;
    }
  }
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true }));
  return false;
}

/** The open chat's phone number from its contact info (⋮ › Contact info, seen 2026-12-21): opens the
 *  panel, reads the number, closes it with Escape. "" when it shows none or doesn't open. */
export async function lookUpPhone(timeoutMs = 3000): Promise<string> {
  const button = chatMenuButton();
  if (!button) return "";
  button.click();
  let item: HTMLElement | undefined;
  for (const end = Date.now() + 1500; !item && Date.now() < end; await sleep(50))
    item = openMenuItems().find((li) => /^(contact|business) info$/i.test(menuItemLabel(li)));
  const escape = () => (document.activeElement ?? document).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true }));
  if (!item) {
    escape();
    return "";
  }
  item.click();
  let phone = "";
  for (const end = Date.now() + timeoutMs; !phone && Date.now() < end; await sleep(100)) phone = contactInfoPhone();
  // Escape with nothing open would close the chat: only while the panel is open
  for (let i = 0; i < 3 && contactInfoOpen(); i++) {
    escape();
    await sleep(300);
  }
  return phone;
}

/** WhatsApp's "3 unread messages" line in the open chat. */
export function unreadDivider(): HTMLElement | null {
  const main = mainPanel();
  if (!main) return null;
  const walk = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const t = walk.currentNode as Text;
    if (/^\d+\s+unread messages?$/i.test((t.textContent ?? "").trim()) && !t.parentElement?.closest("[data-id]")) return t.parentElement;
  }
  return null;
}

/** The open chat's message rows after `el`. */
export const rowsAfter = (el: Element) => rows().filter((r) => !!(el.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING) && !r.contains(el));

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The message mentions him: "@Alex Stone" or "@Alex". */
export function mentionsMe(row: HTMLElement, myName: string): boolean {
  const name = myName.trim();
  if (!name) return false;
  const first = name.split(/\s+/)[0];
  const text = (messageOf(row)?.text ?? textOf(row)).replace(DIR_MARKS, "");
  return new RegExp(`@(${escapeRe(name)}|${escapeRe(first)})(?![\\p{L}\\p{N}])`, "iu").test(text);
}

/** The message replies to one of his: its quoted box's author is "You". */
export function repliesToMe(row: HTMLElement): boolean {
  const quote = row.querySelector(QUOTE);
  const author = quote?.querySelector('span[dir="auto"]')?.textContent?.replace(DIR_MARKS, "").trim() ?? "";
  return /^you$/i.test(author);
}

/** A person's phone number, from the message ids ("@lid" ids hide it); "" if not shown. */
export function chatPhone(): string {
  for (const r of rows()) {
    const m = /(\d{7,15})@c\.us/.exec(r.dataset.id ?? "");
    if (m) return m[1];
  }
  // current WhatsApp keeps numbers out of its ids; a chat not in his contacts is named by its number
  const name = chatName().replace(DIR_MARKS, "").trim();
  const digits = name.replace(/\D/g, "");
  return /^\+?[\d\s().-]+$/.test(name) && digits.length >= 7 && digits.length <= 15 ? digits : "";
}

// ---- the assistant's answers, shown like received messages -------------------------------------------
// Its answers are his own messages, so WhatsApp draws them on the right in green. In its group they are
// shown on the left in the received colour instead (in WhatsApp Edith only: his phone draws them as usual).

const CLEAR = /^(rgba\(0, 0, 0, 0\)|transparent)$/;
const END = /^(flex-end|end|right)$/;

// What it sets is recorded on each element (data-waai-set: per property, its earlier inline value and
// the value set), so it can check its work every pass, set again what WhatsApp reset or redrew, and undo it.
type Was = Record<string, [was: string, ours: string]>;
const marked = (row: HTMLElement) => [row, ...row.querySelectorAll<HTMLElement>("[data-waai-set]")].filter((e) => !!e.dataset.waaiSet);
const wasOf = (e: HTMLElement): Was => JSON.parse(e.dataset.waaiSet || "{}");

function intact(row: HTMLElement, block: HTMLElement): boolean {
  if (block.dataset.waaiReceived !== (row.dataset.id ?? "")) return false;
  return marked(row).every((e) => Object.entries(wasOf(e)).every(([p, [, ours]]) => e.style.getPropertyValue(p) === ours));
}

/** Takes away everything showAsReceived set on this row, back to WhatsApp's own inline styles. */
export function undoReceived(row: HTMLElement): void {
  for (const e of marked(row)) {
    for (const [p, [v]] of Object.entries(wasOf(e))) {
      e.style.removeProperty(p);
      if (v) e.style.setProperty(p, v);
    }
    delete e.dataset.waaiSet;
  }
  for (const b of row.querySelectorAll<HTMLElement>("[data-waai-received]")) delete b.dataset.waaiReceived;
}

/** One of his own rows drawn like a received message. Cheap when already done; done again when WhatsApp
 *  redrew the bubble (an edited message is drawn anew) or reset a style. */
export function showAsReceived(row: HTMLElement, dark: boolean): void {
  const block = pick(row, SEL.block);
  if (!block || intact(row, block)) return;
  undoReceived(row);
  const set = (e: HTMLElement, prop: string, v: string) => {
    const was = wasOf(e);
    const before = was[prop]?.[0] ?? e.style.getPropertyValue(prop);
    e.style.setProperty(prop, v, "important");
    was[prop] = [before, e.style.getPropertyValue(prop)];
    e.dataset.waaiSet = JSON.stringify(was);
  };
  let bubble: HTMLElement | null = null;
  for (let e: HTMLElement | null = block; e && e !== row.parentElement; e = e.parentElement) {
    const cs = getComputedStyle(e);
    if (!bubble && e !== row && cs.backgroundColor && !CLEAR.test(cs.backgroundColor)) bubble = e;
    // whatever puts it on the right: an end-aligned flex row or column, an auto left margin, a float
    if (cs.display.includes("flex")) {
      if (END.test(cs.justifyContent)) set(e, "justify-content", "flex-start");
      if (END.test(cs.alignItems)) set(e, "align-items", "flex-start");
    }
    if (END.test(cs.alignSelf)) set(e, "align-self", "flex-start");
    if (cs.float === "right") set(e, "float", "none");
    if (e !== row && (e.style.marginLeft === "auto" || parseFloat(cs.marginLeft) > 0 || cs.marginLeft === "auto")) {
      set(e, "margin-left", "0px");
      set(e, "margin-right", "auto");
    }
  }
  if (bubble) set(bubble, "background-color", `var(--incoming-background, ${dark ? "#202c33" : "#ffffff"})`);
  // the little tail on the bubble's right-hand corner points the wrong way now
  for (const t of row.querySelectorAll<HTMLElement>('[data-icon*="tail-out"]')) set(t, "display", "none");
  block.dataset.waaiReceived = row.dataset.id ?? "";
}

/** Rows of the open chat that carry its styling. */
export const receivedRows = () => rows().filter((r) => marked(r).length > 0);
