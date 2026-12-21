// His own groups (the assistant's, the summaries'): a group whose only member is him, found by name
// and then remembered by id, so a rename on the phone is followed. Checked again before each send.

import type { BgChat } from "../../shared/bg";

export interface GroupReader {
  call<T>(op: string, ...args: unknown[]): Promise<T>;
}

/** Is he the group's only member? */
export async function onlyMe(reader: GroupReader, chatId: string): Promise<boolean> {
  const [members, me] = await Promise.all([reader.call<string[]>("participants", chatId), reader.call<{ pn: string; lid: string }>("me")]);
  const mine = new Set([me.pn, me.lid].filter(Boolean));
  return members.length > 0 && members.every((m) => mine.has(m));
}

export type Found = { ok: true; chat: BgChat } | { ok: false; why: string; missing?: boolean };

/** By its remembered id, else by name with only him in it. */
export async function findOwnGroup(reader: GroupReader, name: string, rememberedId: string, label: string): Promise<Found> {
  const chats = await reader.call<BgChat[]>("chats");
  const known = rememberedId ? chats.find((c) => c.id === rememberedId && c.isGroup) : undefined;
  const candidates = known ? [known] : chats.filter((c) => c.isGroup && c.name.trim() === name.trim());
  const mine: BgChat[] = [];
  for (const c of candidates) if (await onlyMe(reader, c.id)) mine.push(c);
  if (mine.length === 1) return { ok: true, chat: mine[0] };
  if (known) return { ok: false, why: `Someone else is in ${known.name}: not sending there until it's only you.` };
  if (mine.length > 1) return { ok: false, why: `There are ${mine.length} groups called ${name}: rename or leave the others.` };
  if (candidates.length) return { ok: false, why: `The group ${name} has other people in it: ${label} needs a group with only you.` };
  return { ok: false, why: `There is no group called ${name} with only you in it.`, missing: true };
}
