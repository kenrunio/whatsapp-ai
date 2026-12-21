// Self-healing's one AI call: from the shapes of the marker message and its chat (property names,
// types and sample values found in WhatsApp Web's page), work out the reading map — for each field a
// path of property names. Names only, never code: the answer is checked (src/main/bg/selfheal.ts)
// and then tried against known messages before it is used.

import type { Discovery, ReadingMap } from "../../shared/bg";

export const NEEDED = {
  msg: {
    id: "the message's own id object (serializes to a string like false_<chat>_<code>)",
    chatId: "the id of the chat it is in",
    fromMe: "true when he sent it",
    author: "in a group: the id of the member who wrote it",
    from: "the id of who sent it",
    senderName: "the sender's display name (push name)",
    t: "when, in seconds since 1970",
    type: "the kind: chat (text), image, ptt, video, document, revoked …",
    body: "the text of a text message",
    caption: "the caption of a photo or video",
    filename: "a document's file name",
    quotedId: "the id of the message it replies to",
    forwarded: "true when it was forwarded",
    mentions: "the list of ids it mentions",
    edited: "set when it was edited",
    viewOnce: "true for a view-once message",
    isNew: "true for a message that just arrived (not loaded from history)",
    ack: "a number: 0 waiting, 1 sent, 2 delivered, 3 read, 4 played (his own messages)",
  },
  chat: {
    id: "the chat's id object",
    server: "c.us for a person, g.us for a group",
    name: "the chat's name as shown",
    unread: "the unread count (-1 when marked unread)",
    archived: "true when archived",
    muteExpiration: "when mute ends (seconds; -1 = always)",
    pinned: "set when pinned",
    ephemeral: "disappearing-messages duration (0 = off)",
    t: "last activity, seconds since 1970",
    moreOnPhone: "a number: 0 when the phone has older messages than WhatsApp Web holds",
    msgs: "the collection of its loaded messages",
  },
};

export function selfhealSystem(): string {
  return (
    "WhatsApp Web changed how it stores messages. You get the shape of one known message (the marker) and of its chat, as found in the page: " +
    "property names (a dot means one level down), their types and sample values. Work out where each needed field now is, as a path of property " +
    "names from the message (or chat) object. Use the marker's known values to match: its text, its chat, that he sent it, its time. " +
    "Keep the current map's path where the shape still has it. Paths are names only: never code, calls, brackets or operators. " +
    "\"where\" names the module and export holding the message and chat collections. If \"mismatches\" is given, your last map read those wrong: fix them. " +
    'Answer with JSON only: {"map": {"version": 1, "madeFor": "<whatsapp version>", "where": {"msgs": [module, export], "chats": [module, export]}, "msg": {<field>: [names…]}, "chat": {<field>: [names…]}}}.'
  );
}

export function selfhealPrompt(o: { discovery: Discovery; marker: { text: string; chatId: string; chatName: string; me: string[]; t: number }; current: ReadingMap; mismatches?: string[] }): string {
  return JSON.stringify({
    task: "chat.selfheal",
    needed: NEEDED,
    marker: { text: o.marker.text, chat_id: o.marker.chatId, chat_name: o.marker.chatName, his_ids: o.marker.me, time_seconds: Math.floor(o.marker.t / 1000) },
    whatsapp_version: o.discovery.version,
    where: o.discovery.where,
    message_shape: o.discovery.msg,
    chat_shape: o.discovery.chat,
    current_map: o.current,
    ...(o.mismatches?.length ? { mismatches: o.mismatches } : {}),
  });
}
