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
  /** AI summary (src/preload/summary.ts ⇄ src/main/index.ts; the run is src/main/summary-run.ts) */
  sumGet: "wa:sumGet",
  sumSave: "wa:sumSave",
  sumNow: "wa:sumNow",
  /** make the summaries group (only him in it) */
  sumCreateGroup: "wa:sumCreateGroup",
  /** main → page: a run ended (SummaryOutcome), for the status line */
  sumDone: "wa:sumDone",
  /** main → page: send on screen (WhatsApp's own send broke): (request id, chat name, text) */
  screenSend: "wa:screenSend",
  /** page → main: (request id, sent) */
  screenSent: "wa:screenSent",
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
  /** the chats WhatsApp shows, for leaving some out of the assistant's search */
  sChats: "settings:chats",
  sArchiveDelete: "settings:archiveDelete",
  sAssistantCreate: "settings:assistantCreate",
  sNoteRemove: "settings:noteRemove",
  sNoteEdit: "settings:noteEdit",
} as const;

/** The AI summary dialog's view of the settings. */
export interface SummaryView {
  enabled: boolean;
  times: number[];
  /** "Last summary:" — "13:02 today · 12 chats" */
  line: string;
  target: "group" | "assistant";
  groupName: string;
  /** the assistant's name ("" = no assistant group): offered as a target */
  assistantName: string;
  /** about the target group: "" = fine, else what is wrong ("There is no group called Summaries…") */
  groupProblem: string;
  /** the group is missing: the dialog offers Create the group */
  canCreate: boolean;
}

/** How a run ended. */
export interface SummaryOutcome {
  sent: boolean;
  chats: number;
  error?: string;
  /** chat id → id of the last message summarised, for the chats in the summary */
  bookmarks?: Record<string, string>;
}

