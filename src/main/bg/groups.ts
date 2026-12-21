// His own groups (the assistant's, the summaries'): a group whose only member is him, found by name
// and then remembered by id, so a rename on the phone is followed. Checked again before each send.

import type { BgChat } from "../../shared/bg";

export interface GroupReader {
  call<T>(op: string, ...args: unknown[]): Promise<T>;
}

/** A group just made has no members for a moment, until WhatsApp loads them: how long to wait for them. */
export const memberWait = { tries: 8, gapMs: 1000 };

/** Who is in the group: only him ("me"), someone else too ("others"), or not known: WhatsApp hasn't loaded
 *  its members (after waiting a little for a group just made). */
export async function whoIsIn(reader: GroupReader, chatId: string): Promise<"me" | "others" | "unknown"> {
  const me = await reader.call<{ pn: string; lid: string }>("me");
  const mine = new Set([me.pn, me.lid].filter(Boolean));
  for (let i = 0; i < memberWait.tries; i++) {
    if (i) await new Promise((r) => setTimeout(r, memberWait.gapMs));
    const members = await reader.call<string[]>("participants", chatId);
    if (members.length) return members.every((m) => mine.has(m)) ? "me" : "others";
  }
  return "unknown";
}

/** Is he the group's only member? (Not known counts as no.) */
export async function onlyMe(reader: GroupReader, chatId: string): Promise<boolean> {
  return (await whoIsIn(reader, chatId)) === "me";
}

export type Found = { ok: true; chat: BgChat } | { ok: false; why: string; missing?: boolean };

/** By its remembered id, else by name with only him in it. */
export async function findOwnGroup(reader: GroupReader, name: string, rememberedId: string, label: string): Promise<Found> {
  const chats = await reader.call<BgChat[]>("chats");
  const known = rememberedId ? chats.find((c) => c.id === rememberedId && c.isGroup) : undefined;
  const candidates = known ? [known] : chats.filter((c) => c.isGroup && c.name.trim() === name.trim());
  const mine: BgChat[] = [];
  let unknown = false;
  for (const c of candidates) {
    const who = await whoIsIn(reader, c.id);
    if (who === "me") mine.push(c);
    if (who === "unknown") unknown = true;
  }
  if (mine.length === 1) return { ok: true, chat: mine[0] };
  if (known && unknown) return { ok: false, why: `WhatsApp hasn't loaded who is in ${known.name} yet: try again in a moment.` };
  if (known) return { ok: false, why: `Someone else is in ${known.name}: not sending there until it's only you.` };
  if (mine.length > 1) return { ok: false, why: `There are ${mine.length} groups called ${name}: rename or leave the others.` };
  if (candidates.length) return { ok: false, why: `The group ${name} has other people in it: ${label} needs a group with only you.` };
  return { ok: false, why: `There is no group called ${name} with only you in it.`, missing: true };
}
