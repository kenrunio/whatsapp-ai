// The messages between the WhatsApp page / Settings window and the main process.

import type { NotifySettings } from "./notify";

export interface ChatMessage {
  from: string;
  me: boolean;
  time: string;
  text: string;
  /** WhatsApp's id of the message row (AI conversation) */
  id?: string;
  /** YYYY-MM-DD, when the time stamp has a readable date (AI conversation) */
  date?: string;
}

/** The open chat, as the WhatsApp page shows it (oldest message first). */
export interface ChatContext {
  chat: string;
  isGroup: boolean;
  messages: ChatMessage[];
}

/** Every call answers this way, so the page can show the error text as it is. */
export type Result<T> = { ok: true; value: T } | { ok: false; error: string; code?: string };

export interface PageStatus {
  configured: boolean;
  myLanguage: string;
  theirLanguage: string;
  google: boolean;
  notifications: NotifySettings;
  /** the e2e run (fake model): every wait of an AI conversation is a tenth as long */
  fastTiming: boolean;
  /** how the AI refers to the user: the AI summary looks for "@<name>" */
  myName: string;
}

export interface Attachment {
  name: string;
  mime: string;
  data: Uint8Array;
}

export interface ReviewReply {
  text: string;
  attachments: Attachment[];
  applied: number;
  /** files found but too big to attach */
  skipped: string[];
}

export const CH = {
  status: "wa:status",
  translateIn: "wa:translateIn",
  translateOut: "wa:translateOut",
  review: "wa:review",
  openSettings: "wa:openSettings",
  notificationClicked: "wa:notificationClicked",
  /** a notification was shown (not held back): flash the taskbar */
  notified: "wa:notified",
  alwaysNotify: "wa:alwaysNotify",
  settingsChanged: "wa:settingsChanged",
  /** AI conversation (src/preload/conversation.ts ⇄ src/main/conversation.ts) */
  convGet: "wa:convGet",
  convStart: "wa:convStart",
  convStop: "wa:convStop",
  convNext: "wa:convNext",
  convSent: "wa:convSent",
  /** AI summary (src/preload/summary.ts ⇄ src/main/index.ts) */
  sumGet: "wa:sumGet",
  sumSave: "wa:sumSave",
  sumNow: "wa:sumNow",
  /** the page shows the chat list: a run may start */
  sumReady: "wa:sumReady",
  /** the chat opened and not yet marked unread again (null: none) */
  sumOpened: "wa:sumOpened",
  sumWrite: "wa:sumWrite",
  sumFinish: "wa:sumFinish",
  /** Not now, on the warning */
  sumSkip: "wa:sumSkip",
  /** main → page: run now ({ manual, bookmarks }) */
  sumStart: "wa:sumStart",
  /** main → page: warn that a run starts in so many seconds */
  sumWarn: "wa:sumWarn",
  /** background reading: page script → preload → main ({__waaiEvt: nonce, event}) */
  bgEvent: "wa:bgEvent",
  sGet: "settings:get",
  sSet: "settings:set",
  sSetKey: "settings:setKey",
  sTestAi: "settings:testAi",
  sListModels: "settings:listModels",
  sImportGoogle: "settings:importGoogleClient",
  sGoogleSignIn: "settings:googleSignIn",
  sGoogleSignOut: "settings:googleSignOut",
  sAddFolder: "settings:addFolder",
} as const;

/** The AI summary dialog's view of the settings. */
export interface SummaryView {
  enabled: boolean;
  times: number[];
  /** "Last summary:" — "13:02 today · 12 chats" */
  line: string;
}

/** How a run ended. */
export interface SummaryOutcome {
  sent: boolean;
  chats: number;
  error?: string;
  /** chatKey → id of the last message summarised, for the chats in the summary */
  bookmarks?: Record<string, string>;
  /** sent, but some chats went wrong ("couldn't read X; couldn't mark Y unread again") */
  problems?: string;
  /** chatKey → phone numbers looked up in this run ("" = none shown) */
  phones?: Record<string, string>;
}

/** main → page: run now */
export interface SummaryStart {
  manual: boolean;
  bookmarks: Record<string, string>;
  /** chatKey → phone numbers already looked up */
  phones: Record<string, string>;
}
