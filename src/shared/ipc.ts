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
  /** the assistant's name while it is set up ("" otherwise): its answers in its group are shown on the left */
  assistantName?: string;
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
  openAbout: "wa:openAbout",
  /** the AI search button at the top of the chat list: open the assistant's group, or Personal Settings where it is set up */
  aiSearch: "wa:aiSearch",
  /** main → Personal Settings: show this section ("ai", "assistant") */
  sGoto: "settings:goto",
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
  /** the page, before pressing Send on screen: is the open chat the one this send was meant for? */
  screenConfirm: "wa:screenConfirm",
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
  sImportGoogleText: "settings:importGoogleClientText",
  sOpenGoogleStep: "settings:openGoogleStep",
  sGoogleSignIn: "settings:googleSignIn",
  sGoogleSignOut: "settings:googleSignOut",
  sAddFolder: "settings:addFolder",
  /** where the Claude CLI is, and its version */
  sCliStatus: "settings:cliStatus",
  /** where the Codex CLI is, and its version */
  sCodexStatus: "settings:codexStatus",
  /** copy the CLI's install line; open its setup guide */
  sCopyCliCmd: "settings:copyCliCmd",
  sOpenCliGuide: "settings:openCliGuide",
  sArchiveDelete: "settings:archiveDelete",
  sArchivePhoneContinue: "settings:archivePhoneContinue",
  sAssistantCreate: "settings:assistantCreate",
  /** the assistant's memory document (markdown) */
  sMemoryGet: "settings:memoryGet",
  sMemorySave: "settings:memorySave",
  /** the update check (src/main/update.ts): Check for updates, Download and install, Later, Skip this version */
  sUpdateCheck: "settings:updateCheck",
  sUpdateInstall: "settings:updateInstall",
  sUpdateLater: "settings:updateLater",
  sUpdateSkip: "settings:updateSkip",
} as const;

/** The AI summary dialog's view of the settings. */
export interface SummaryView {
  enabled: boolean;
  times: number[];
  /** "Last summary:" — "13:02 today · 12 chats" */
  line: string;
  target: "group" | "assistant" | "me";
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

