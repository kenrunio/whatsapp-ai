// The on-screen send, used only when WhatsApp's own send (src/preload/internals.ts) breaks after an
// update: open the chat from the chat list, check it is the right one, put the text in the box, press
// send, and check the newest message is his. Never anything with { or }. Self-healing covers reading,
// not actions, so this is the fallback for sending (design 2026-12-21 §6).

import { chatKey } from "../shared/summary";
import { chatListScroller, composer, composerText, isChatOpen, listRows, newestRow, openRow, rowName, sendButton, setComposerText } from "./dom";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const flat = (s: string) => s.replace(/\s+/g, " ").trim();

async function until(ok: () => boolean, ms: number): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (ok()) return true;
  return ok();
}

async function findRow(chat: string): Promise<HTMLElement | null> {
  const match = (r: HTMLElement) => chatKey(rowName(r)) === chatKey(chat);
  const here = listRows().find(match);
  if (here) return here;
  const list = chatListScroller();
  if (!list) return null;
  list.scrollTop = 0;
  for (;;) {
    await sleep(150);
    const row = listRows().find(match);
    if (row) return row;
    if (list.scrollTop + list.clientHeight >= list.scrollHeight - 2) return null;
    list.scrollTop += Math.max(100, list.clientHeight * 0.8);
  }
}

export async function screenSend(chat: string, text: string): Promise<boolean> {
  if (!chat || !text || /[{}]/.test(text)) return false;
  const row = await findRow(chat);
  if (!row) return false;
  openRow(row);
  if (!(await until(() => isChatOpen(chat), 5000))) return false;
  const box = composer();
  // something of his in the box: leave it alone
  if (!box || composerText(box).trim()) return false;
  if (!isChatOpen(chat)) return false;
  const before = newestRow()?.id ?? "";
  if (!(await setComposerText(box, text)) || flat(composerText(box)) !== flat(text)) return false;
  if (!isChatOpen(chat)) return false;
  const send = sendButton();
  if (!send) return false;
  send.click();
  return until(() => newestRow()?.id !== before && !!newestRow()?.me, 10_000);
}
