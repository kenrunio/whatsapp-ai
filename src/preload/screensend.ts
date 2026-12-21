// The on-screen send, used only when WhatsApp's own send (src/preload/internals.ts) breaks after an
// update: open the chat from the chat list, check it is the right one, put the text in the box, press
// send, and check the newest message is his. Never anything with { or }. Self-healing covers reading,
// not actions, so this is the fallback for sending (design 2026-12-21 §6).

import { chatKey } from "../shared/summary";
import { chatListScroller, composer, composerText, isChatOpen, isGroupChat, listRows, newestRow, openRow, rowName, sendButton, setComposerText } from "./dom";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const flat = (s: string) => s.replace(/\s+/g, " ").trim();

async function until(ok: () => boolean, ms: number): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (ok()) return true;
  return ok();
}

/** Every row with this name, going through the whole list (rows are reused as it scrolls, so a
 *  row is counted once per name it was seen with at a different place). */
async function countRows(chat: string): Promise<number> {
  const match = (r: HTMLElement) => chatKey(rowName(r)) === chatKey(chat);
  const seen = new Set<string>();
  const look = () => {
    for (const r of listRows().filter(match)) seen.add(`${r.getBoundingClientRect().top + (chatListScroller()?.scrollTop ?? 0)}|${listRows().indexOf(r)}`);
  };
  const list = chatListScroller();
  if (!list || list.scrollHeight <= list.clientHeight + 2) {
    look();
    return seen.size;
  }
  list.scrollTop = 0;
  for (;;) {
    await sleep(150);
    look();
    if (list.scrollTop + list.clientHeight >= list.scrollHeight - 2) return seen.size;
    list.scrollTop += Math.max(100, list.clientHeight * 0.8);
  }
}

/** The one row with this name; null if none or more than one (a contact who shares his group's
 *  name must never get the text). */
async function findRow(chat: string): Promise<HTMLElement | null> {
  if ((await countRows(chat)) !== 1) return null;
  const match = (r: HTMLElement) => chatKey(rowName(r)) === chatKey(chat);
  const here = listRows().find(match);
  if (here) return here;
  const list = chatListScroller();
  if (!list) return null;
  list.scrollTop = 0;
  for (;;) {
    await sleep(150);
    const row = listRows().find(match);
    if (row) {
      row.scrollIntoView?.({ block: "nearest" });
      return row;
    }
    if (list.scrollTop + list.clientHeight >= list.scrollHeight - 2) return null;
    list.scrollTop += Math.max(100, list.clientHeight * 0.8);
  }
}

/** `confirm`: main's word that the chat now open is the very group it meant (by id, not by name: another
 *  group may carry the name while his own is archived). Without a yes nothing is sent. */
export async function screenSend(chat: string, text: string, confirm?: () => Promise<boolean>): Promise<boolean> {
  if (!chat || !text || /[{}]/.test(text) || !confirm) return false;
  const row = await findRow(chat);
  if (!row) return false;
  openRow(row);
  if (!(await until(() => isChatOpen(chat), 5000))) return false;
  // only ever his own group: a person's chat with that name is never written in
  if (!isGroupChat()) return false;
  const box = composer();
  // something of his in the box: leave it alone
  if (!box || composerText(box).trim()) return false;
  if (!isChatOpen(chat)) return false;
  const before = newestRow()?.id ?? "";
  if (!(await setComposerText(box, text)) || flat(composerText(box)) !== flat(text)) return false;
  if (!(await confirm().catch(() => false))) {
    // not the group it was meant for: nothing of this stays in someone else's box
    await setComposerText(box, "").catch(() => false);
    return false;
  }
  // nothing changed while main was asked
  if (!isChatOpen(chat) || !isGroupChat() || composer() !== box || flat(composerText(box)) !== flat(text)) return false;
  const send = sendButton();
  if (!send) return false;
  send.click();
  return until(() => newestRow()?.id !== before && !!newestRow()?.me, 10_000);
}
