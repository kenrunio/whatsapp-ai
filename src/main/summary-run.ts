// The AI summary, on background reading: the unread chats and their new messages straight from
// WhatsApp Web's own data — no chat is opened, so no blue ticks and nothing to mark unread again —
// written by the AI and sent into his summaries group (or the assistant's group), checked just
// before sending, then marked unread so his phone shows it.
// Design: docs/superpowers/specs/2026-12-21-background-reading-design.md §5 (what it summarises and how
// the message looks: docs/superpowers/specs/2026-12-20-ai-summary-design.md).

import { hostname } from "node:os";

import type { BgChat, BgMsg } from "../shared/bg";
import type { SummaryOutcome } from "../shared/ipc";
import { isSummaryPreview, type SumChat, type SumInput, type SumMessage, type SummarySettings } from "../shared/summary";
import { findOwnGroup, onlyMe, type GroupReader } from "./bg/groups";
import type { Patch, Settings } from "./settings";

/** at most this many new messages are read from one chat */
export const CAP = 300;
/** a summary he sent this recently (from another PC) means this run isn't needed */
const ANOTHER_PC_MS = 2 * 60_000;

export const summaryDescription = (pc: string) => `Your WhatsApp summaries. They only come while ${pc} is on and WhatsApp Edith is running.`;

const pad = (n: number) => String(n).padStart(2, "0");
const when = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const skippedChat = (c: BgChat) => c.id.endsWith("@newsletter") || c.id.endsWith("@broadcast");
const textOf = (m: BgMsg) => (m.kind === "text" ? m.text : m.text ? `(${m.kind}) ${m.text}` : `(${m.kind})`);

/** The unread chats and their new messages. */
export async function collect(reader: GroupReader, s: SummarySettings, me: { pn: string; lid: string; first: string }, exclude: Set<string>): Promise<SumInput & { bookmarks: Record<string, string> }> {
  const mine = new Set([me.pn, me.lid].filter(Boolean));
  const chats = (await reader.call<BgChat[]>("chats")).filter((c) => c.unread !== 0 && !c.archived && !mine.has(c.id) && !exclude.has(c.id) && !skippedChat(c));
  const stillUnread: string[] = [];
  const out: SumChat[] = [];
  const bookmarks: Record<string, string> = {};
  // people first, then groups
  for (const c of [...chats.filter((x) => !x.isGroup), ...chats.filter((x) => x.isGroup)]) {
    if (c.unread < 0) {
      stillUnread.push(c.name);
      continue;
    }
    const want = Math.min(c.unread, CAP);
    const list = await reader.call<BgMsg[]>("messages", c.id, { max: want + 2 + 50, loadEarlier: true });
    let start = Math.max(0, list.length - c.unread);
    const mark = s.bookmarks[c.id] ? list.findIndex((m) => m.id === s.bookmarks[c.id]) : -1;
    if (mark >= 0 && mark + 1 > start) start = mark + 1;
    const fresh = list.slice(start);
    if (!fresh.length) {
      stillUnread.push(c.name);
      continue;
    }
    const picked = fresh.slice(-CAP);
    // the bookmark ends the new part; otherwise WhatsApp's count says how many there were, loaded or not
    const skipped = Math.max(0, (mark >= 0 ? fresh.length : Math.max(c.unread, fresh.length)) - picked.length);
    const myIds = list.filter((m) => m.fromMe).map((m) => m.id);
    const toMsg = (m: BgMsg, forMe: boolean): SumMessage => ({
      id: m.id,
      from: m.fromMe ? me.first || "me" : m.senderName || (c.isGroup ? m.sender.split("@")[0] : c.name),
      me: m.fromMe,
      time: when(m.t),
      text: textOf(m),
      forMe,
    });
    const messages = picked.map((m) =>
      toMsg(m, !m.fromMe && (m.mentions.some((x) => mine.has(x)) || (!!m.quotedId && myIds.some((id) => id.split("_").includes(m.quotedId))))),
    );
    const at = list.indexOf(picked[0]);
    const earlier = c.isGroup || at <= 0 ? [] : list.slice(Math.max(0, at - 2), at).map((m) => toMsg(m, false));
    out.push({ chat: c.name, isGroup: c.isGroup, phone: c.isGroup ? "" : c.phone, count: messages.length, skipped, messages, ...(earlier.length ? { earlier } : {}), lastId: picked[picked.length - 1].id });
    bookmarks[c.id] = picked[picked.length - 1].id;
  }
  return { chats: out, stillUnread, startedAt: Date.now(), bookmarks };
}

export interface GroupDeps {
  reader: GroupReader;
  settings: () => Settings;
  save: (p: Patch) => void;
  pcName?: string;
}

/** The summaries group's id (finding it by name the first time), or why there is none. */
async function target(d: GroupDeps): Promise<{ id: string } | { why: string }> {
  const st = d.settings();
  // his own chat ("Message yourself"): only he is in it by nature
  if (st.summary.target === "me") {
    const me = await d.reader.call<{ pn: string; lid: string }>("me");
    return me.pn ? { id: me.pn } : { why: "WhatsApp hasn't said who you are yet" };
  }
  if (st.summary.target === "assistant") {
    const id = st.assistant.groupId;
    if (!id) return { why: "No assistant group" };
    return (await onlyMe(d.reader, id)) ? { id } : { why: `Someone else is in ${st.assistant.name || "the assistant's group"}: not sending there.` };
  }
  const f = await findOwnGroup(d.reader, st.summary.groupName, st.summary.groupId, "the summary");
  if (!f.ok) return { why: f.missing ? "No summaries group" : f.why };
  if (st.summary.groupId !== f.chat.id) d.save({ summary: { groupId: f.chat.id } });
  if (f.chat.name.trim() && f.chat.name.trim() !== st.summary.groupName) d.save({ summary: { groupName: f.chat.name.trim() } });
  if (d.settings().summary.descSet !== d.settings().summary.groupName) {
    try {
      await d.reader.call("setDescription", f.chat.id, summaryDescription(d.pcName ?? hostname()));
      d.save({ summary: { descSet: d.settings().summary.groupName } });
    } catch {
      // tried again next run
    }
  }
  return { id: f.chat.id };
}

/** Personal Settings / the dialog: make the summaries group, with only him in it. */
export async function createSummaryGroup(d: GroupDeps): Promise<string> {
  const name = d.settings().summary.groupName.trim() || "Summaries";
  const id = await d.reader.call<string>("createGroup", name);
  d.save({ summary: { groupId: id, groupName: name, descSet: "" } });
  await target(d);
  return id;
}

export interface RunDeps extends GroupDeps {
  /** the AI writes the summary: the message(s) to send */
  write: (input: SumInput) => Promise<string[]>;
  /** background reading works (after self-healing, if it was needed) */
  healthy: () => boolean | Promise<boolean>;
}

export async function runSummary(d: RunDeps): Promise<SummaryOutcome> {
  if (!(await d.healthy())) return { sent: false, chats: 0, error: "Background reading needs an update" };
  const t = await target(d);
  if ("why" in t) return { sent: false, chats: 0, error: t.why };
  // another PC's summary, just sent?
  const newest = (await d.reader.call<BgMsg[]>("messages", t.id, { max: 1 })).at(-1);
  const ours = (d.settings().summary.sentIds ?? []).includes(newest?.id ?? "");
  if (newest?.fromMe && !ours && isSummaryPreview(newest.text) && Date.now() - newest.t < ANOTHER_PC_MS) return { sent: false, chats: 0, error: "Sent from another PC" };

  const st = d.settings();
  const me = await d.reader.call<{ pn: string; lid: string }>("me");
  const exclude = new Set([t.id, st.summary.groupId, st.assistant.groupId].filter(Boolean));
  const input = await collect(d.reader, st.summary, { ...me, first: st.ai.myName.split(/\s+/)[0] ?? "" }, exclude);
  if (!input.chats.length) return { sent: false, chats: 0 };
  const parts = await d.write(input);
  if (!parts.length) return { sent: false, chats: 0 };

  // checked right before sending
  const again = await target(d);
  if ("why" in again || again.id !== t.id) return { sent: false, chats: 0, error: "why" in again ? again.why : "The summaries group changed" };
  const ids: string[] = [];
  try {
    for (const p of parts) ids.push(await d.reader.call<string>("sendText", t.id, p));
  } finally {
    if (ids.length) d.save({ summary: { sentIds: ids } });
  }
  try {
    await d.reader.call("markUnread", t.id);
  } catch {
    // the summary is there anyway
  }
  return { sent: true, chats: input.chats.length, bookmarks: input.bookmarks };
}
