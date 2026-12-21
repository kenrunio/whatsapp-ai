// Background reading: what the page script (src/preload/internals.ts) and the main process share.
// Design: docs/superpowers/specs/2026-12-21-background-reading-design.md.

/** Where each field of a message / chat is in WhatsApp Web's own objects: a path of property names.
 *  Only names: never code. Self-healing (src/main/bg/selfheal.ts) makes a new one after an update. */
export interface ReadingMap {
  version: number;
  /** the WhatsApp Web version it was made for ("" = built in) */
  madeFor: string;
  /** [module, export] of the message and chat collections */
  where: { msgs: [string, string]; chats: [string, string] };
  /** ack (sent / delivered / read) is optional: maps self-healing saved before 1.3.9 have none */
  msg: Record<MsgField, string[]> & { ack?: string[] };
  /** moreOnPhone (the phone has older messages) is optional: maps saved before 1.5.0 have none */
  chat: Record<ChatField, string[]> & { moreOnPhone?: string[] };
}

export type MsgField = "id" | "chatId" | "fromMe" | "author" | "from" | "senderName" | "t" | "type" | "body" | "caption" | "filename" | "quotedId" | "forwarded" | "mentions" | "edited" | "viewOnce" | "isNew";
export type ChatField = "id" | "server" | "name" | "unread" | "archived" | "muteExpiration" | "pinned" | "ephemeral" | "t" | "msgs";

export const MSG_FIELDS: MsgField[] = ["id", "chatId", "fromMe", "author", "from", "senderName", "t", "type", "body", "caption", "filename", "quotedId", "forwarded", "mentions", "edited", "viewOnce", "isNew"];
export const CHAT_FIELDS: ChatField[] = ["id", "server", "name", "unread", "archived", "muteExpiration", "pinned", "ephemeral", "t", "msgs"];
/** fields that must read on every message / chat for reading to be healthy */
export const REQUIRED_MSG: MsgField[] = ["id", "chatId", "fromMe", "t", "type"];
export const REQUIRED_CHAT: ChatField[] = ["id", "server", "name", "unread", "t", "msgs"];

/** From the real WhatsApp, 2.3000.1060140677 (e2e/probe-internals.mjs, 21 Dec 2026). */
export const DEFAULT_MAP: ReadingMap = {
  version: 1,
  madeFor: "",
  where: { msgs: ["WAWebCollections", "Msg"], chats: ["WAWebCollections", "Chat"] },
  msg: {
    id: ["id"],
    chatId: ["id", "remote"],
    fromMe: ["id", "fromMe"],
    author: ["author"],
    from: ["from"],
    senderName: ["notifyName"],
    t: ["t"],
    type: ["type"],
    body: ["body"],
    caption: ["caption"],
    filename: ["filename"],
    quotedId: ["quotedStanzaID"],
    forwarded: ["isForwarded"],
    mentions: ["mentionedJidList"],
    edited: ["latestEditMsgKey"],
    viewOnce: ["isViewOnce"],
    isNew: ["isNewMsg"],
    ack: ["ack"],
  },
  chat: {
    id: ["id"],
    server: ["id", "server"],
    name: ["formattedTitle"],
    unread: ["unreadCount"],
    archived: ["archive"],
    muteExpiration: ["muteExpiration"],
    pinned: ["pin"],
    ephemeral: ["ephemeralDuration"],
    t: ["t"],
    msgs: ["msgs"],
    moreOnPhone: ["endOfHistoryTransferType"],
  },
};

export interface BgMsg {
  id: string;
  chatId: string;
  fromMe: boolean;
  /** who wrote it: his id for his own, the chat for a person, the member in a group */
  sender: string;
  senderName: string;
  /** milliseconds */
  t: number;
  /** text, photo, voice message, video, document, sticker, location, contact, poll, deleted, other */
  kind: string;
  /** the text, a caption, or a document's file name */
  text: string;
  quotedId: string;
  forwarded: boolean;
  mentions: string[];
  edited: boolean;
  viewOnce: boolean;
  /** his own messages only: 0 waiting, 1 sent, 2 delivered, 3 read (in a group: by everyone), 4 played */
  ack?: number;
}

export interface BgChat {
  id: string;
  name: string;
  isGroup: boolean;
  /** -1 = marked unread */
  unread: number;
  archived: boolean;
  muted: boolean;
  pinned: boolean;
  /** disappearing messages are on */
  ephemeral: boolean;
  /** last activity, milliseconds */
  t: number;
  /** digits, when WhatsApp's id holds a phone number ("" otherwise) */
  phone: string;
}

/** ephemeral: the message's chat has disappearing messages on (nothing of it is kept) */
export type BgEvent = { kind: "msg"; msg: BgMsg; ephemeral?: boolean } | { kind: "edit"; msg: BgMsg } | { kind: "revoke"; chatId: string; id: string };

export interface Health {
  ok: boolean;
  /** "msg.body", "chat.name", "collections", "require"… */
  problems: string[];
  /** which actions WhatsApp still offers */
  actions: Record<string, boolean>;
  version: string;
}

/** One field of an object found by discover(): its type and, for short plain values, a sample. */
export interface FieldShape {
  type: string;
  sample?: string | number | boolean;
}

export interface Discovery {
  found: boolean;
  msg: Record<string, FieldShape>;
  /** sub-objects of the message one level down ("id.fromMe"…) */
  chat: Record<string, FieldShape>;
  where: { msgs: [string, string]; chats: [string, string] } | null;
  version: string;
}

/** What validate() compares a map against. */
export interface Expected {
  marker?: { chatId: string; text: string };
  msgs?: { id: string; chatId: string; text: string; fromMe?: boolean }[];
  chats?: { id: string; name: string }[];
}

export const KINDS: Record<string, string> = {
  chat: "text",
  image: "photo",
  ptt: "voice message",
  audio: "voice message",
  video: "video",
  document: "document",
  sticker: "sticker",
  location: "location",
  vcard: "contact",
  multi_vcard: "contact",
  poll_creation: "poll",
  revoked: "deleted",
  album: "photo",
};

export const kindOf = (type: string) => KINDS[type] ?? "other";
