// WhatsApp Edith: WhatsApp Web in a desktop window (calls, notifications, files, tray — like
// WhatsApp Desktop), with the AI features injected by preload/whatsapp.ts and served here.

import { BrowserWindow, Menu, clipboard, safeStorage, Notification, Tray, app, desktopCapturer, dialog, ipcMain, nativeImage, net, powerMonitor, session, shell, type IpcMainInvokeEvent, type WebContents } from "electron";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

import { CH, ChatContext, PageStatus, Result, ReviewReply, type SummaryOutcome, type SummaryView } from "../shared/ipc";
import { sameChat } from "../shared/notify";
import { AiConfig, complete, completeJson } from "./ai/client";
import { review, translateOut } from "./ai/compose";
import { converse } from "./ai/converse";
import { summarize } from "./ai/summary";
import { SummarySchedule } from "./summary";
import { createSummaryGroup, runSummary } from "./summary-run";
import { findOwnGroup } from "./bg/groups";
import { lastRunLine, summaryMessages, validateTimes } from "../shared/summary";
import { Conversations, rememberedForm, savedWith } from "./conversation";
import { QUIT_ARG, wantsQuit } from "./quit";
import { ConvDecision, ConvForm, ConvView } from "../shared/conversation";
import { FAKE_KEY, startFake } from "./ai/fake";
import { ModelList, fetchModels } from "./ai/models";
import { AiError, PROVIDERS, Provider, isLocalCli } from "./ai/provider";
import { TranslationCache, translateTexts } from "./ai/translate";
import { MIME, ext } from "./files";
import * as google from "./google/auth";
import { GOOGLE_SETUP_LINKS } from "./google/clientfile";
import { ConnectionWatch } from "./connection";
import { aiConfig, aiReady, defaultModel, getSecret, getSettings, keyName, setSecret, setSettings, type Patch } from "./settings";
import { CONVERSE_SPECS, SPECS, clock, toolRunner } from "./tools";
import { Reader } from "./bg/reader";
import { Memory } from "./assistant/memory";
import { allowedTools, mcpConfigFor, removeConfig, startToolHost, type ToolHost } from "./mcp-host";
import { loadMap, saveMap } from "./bg/map";
import { healReading, healTarget, safeMap } from "./bg/selfheal";
import { cliStatus } from "./ai/cli";
import { codexStatus } from "./ai/codex";
import { fallbackSender } from "./bg/send";
import { chatListSettled } from "./bg/settled";
import { selfhealSystem } from "./ai/selfheal";
import type { BgChat } from "../shared/bg";
import { ArchiveSync } from "./archive/sync";
import { applyArchive, archiveFile, currentArchive, eraseArchive } from "./archive/service";
import { readSleep, sleepWarning } from "./sleep";
import { Assistant, botName } from "./assistant/assistant";
import { assistantSpecs } from "./assistant/tools";
import { answerQuestion } from "./ai/assistant";
import { REPO, Updater } from "./update";

// The app was called "WhatsApp AI" until 1.5.9: its data folder keeps that name, so the rename to WhatsApp
// Edith loses nothing (settings, AI search's database, the WhatsApp sign-in). Set before anything reads it.
const DATA_FOLDER = ["WhatsApp", "AI"].join(" ");
if (process.env.WA_AI_USER_DATA) app.setPath("userData", process.env.WA_AI_USER_DATA);
else app.setPath("userData", path.join(app.getPath("appData"), DATA_FOLDER));
/** e2e/probe-*.mjs on his real profile: the page script only; nothing read into AI search, no answers,
 *  no summaries (a probe once marked his history read after a few chats) */
const PROBE = process.env.WA_AI_PROBE === "1";

const WA_URL = process.env.WA_AI_URL ?? "https://web.whatsapp.com/";
const PARTITION = "persist:whatsapp";
// WhatsApp Web only serves browsers it knows: present as the Chrome this Electron is built on
const CHROME_UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;
app.userAgentFallback = CHROME_UA;
// Windows names notifications after the Start-menu shortcut with this id. Not installed, Electron
// adds an "Electron" shortcut of its own on the first notification — under the installed app's id,
// that would rename the installed app's notifications "Electron" too
app.setAppUserModelId(app.isPackaged ? "com.ekgir.whatsappai" : "com.ekgir.whatsappai.dev");

const asset = (f: string) => path.join(__dirname, "assets", f);
let win: BrowserWindow | null = null;
let settingsWin: BrowserWindow | null = null;
let aboutWin: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;

// started from "Quit WhatsApp Edith" (taskbar right-click) with nothing running: nothing to do
if (!app.requestSingleInstanceLock() || wantsQuit(process.argv)) app.quit();
app.on("second-instance", (_e, argv) => (wantsQuit(argv) ? quit() : showMain()));

function showMain() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// ---- window state --------------------------------------------------------------------------------

const stateFile = () => path.join(app.getPath("userData"), "window.json");

function loadBounds(): { width: number; height: number; x?: number; y?: number; maximized?: boolean } {
  try {
    return { width: 1280, height: 860, ...JSON.parse(readFileSync(stateFile(), "utf8")) };
  } catch {
    return { width: 1280, height: 860 };
  }
}

function saveBounds() {
  if (!win) return;
  const b = win.getNormalBounds();
  writeFileSync(stateFile(), JSON.stringify({ ...b, maximized: win.isMaximized() }));
}

// ---- translation cache (on disk, per target language + text) -------------------------------------

const MAX_CACHE = 20_000;

function diskCache(): TranslationCache {
  const file = path.join(app.getPath("userData"), "translations.json");
  let map: Map<string, string> | null = null;
  let timer: NodeJS.Timeout | null = null;
  const load = () => {
    if (map) return map;
    try {
      map = new Map(Object.entries(JSON.parse(readFileSync(file, "utf8"))));
    } catch {
      map = new Map();
    }
    return map;
  };
  const save = () => {
    timer = null;
    const m = load();
    while (m.size > MAX_CACHE) m.delete(m.keys().next().value!);
    writeFileSync(`${file}.tmp`, JSON.stringify(Object.fromEntries(m)));
    renameSync(`${file}.tmp`, file);
  };
  return {
    get: (k) => load().get(k),
    set: (k, v) => {
      load().set(k, v);
      timer ??= setTimeout(save, 2000);
    },
  };
}

// ---- IPC -----------------------------------------------------------------------------------------

const waOrigin = new URL(WA_URL).origin;

/** Only our own pages may call: WhatsApp Web (top frame) and the Settings window. */
function fromWhatsApp(e: IpcMainInvokeEvent) {
  const u = e.senderFrame?.url ?? "";
  return e.sender === win?.webContents && e.senderFrame === e.sender.mainFrame && (waOrigin === "null" ? u.startsWith("file:") : u.startsWith(waOrigin));
}
/** The Settings window, and only while it shows our own settings page (never a page it was navigated to). */
function isSettingsPage(url: string) {
  try {
    const u = new URL(url);
    return u.protocol === "file:" && u.pathname.endsWith("/settings.html");
  } catch {
    return false;
  }
}
const fromSettings = (e: IpcMainInvokeEvent) =>
  !!settingsWin && e.sender === settingsWin.webContents && e.senderFrame === e.sender.mainFrame && isSettingsPage(e.senderFrame?.url ?? "");

function failure(e: unknown): Result<never> {
  if (e instanceof AiError) return { ok: false, error: e.message, code: e.code };
  return { ok: false, error: e instanceof Error ? e.message : String(e) };
}

function handle<A extends unknown[], T>(channel: string, guard: (e: IpcMainInvokeEvent) => boolean, fn: (...args: A) => Promise<T> | T) {
  ipcMain.handle(channel, async (e, ...args) => {
    if (!guard(e)) return { ok: false, error: "Not allowed." };
    try {
      return { ok: true, value: await fn(...(args as A)) };
    } catch (err) {
      return failure(err);
    }
  });
}

const me = () => ({ name: getSettings().ai.myName, gender: getSettings().ai.myGender });
/** Some WhatsApp notifications are held back (Personal Settings › Windows notifications). */
const filtering = () => getSettings().notifications.blockGroups || getSettings().notifications.blockPersonal;
const MAX_ATTACH = 100 * 1024 * 1024;

function pageStatus(): PageStatus {
  const s = getSettings();
  return {
    configured: !!process.env.WA_AI_FAKE_BASE || aiReady(s.ai.provider),
    myLanguage: s.ai.myLanguage,
    theirLanguage: s.ai.theirLanguage,
    google: google.isSignedIn(),
    notifications: s.notifications,
    fastTiming: !!process.env.WA_AI_FAKE_BASE,
    myName: s.ai.myName,
    assistantName: s.assistant.enabled && s.assistant.groupId ? s.assistant.name : "",
  };
}

// ---- models: Google retires model names, so the default comes from the provider -----------------

const DAY = 24 * 3600 * 1000;

/** Ask the provider which models this key can use; its recommendation becomes the default. */
async function refreshModels(provider: Provider, typedKey = ""): Promise<ModelList> {
  const fake = process.env.WA_AI_FAKE_BASE;
  // the CLI takes Claude Code's own model names
  if (provider === "cli") return { models: CLI_MODELS, recommended: null };
  // Codex's own default: which models a ChatGPT account may use changes, and it refuses the others
  if (provider === "codex") return { models: [], recommended: null };
  const key = typedKey.trim() || getSecret(keyName(provider)) || (fake ? FAKE_KEY : "");
  // no key yet: the well-known models, so the list isn't empty; the key's own list replaces it
  if (!key) return { models: KNOWN_MODELS[provider], recommended: null };
  const list = await fetchModels({ provider, base: fake ?? PROVIDERS[provider].base, key, demo: !!fake }, PROVIDERS[provider].defaultModel);
  if (list.recommended && !fake) {
    const ai = getSettings().ai;
    setSettings({ ai: { recommended: { ...ai.recommended, [provider]: list.recommended }, modelsCheckedAt: Date.now() } });
  }
  return list;
}

/** Run an AI call; if the provider has retired the default model, refresh the recommendation and try once more. */
/** Claude Code's install line (its official installer) and setup guide, shown in Personal Settings */
const CLI_INSTALL = "irm https://claude.ai/install.ps1 | iex";
const CLI_GUIDE = "https://docs.claude.com/en/docs/claude-code/setup";
/** Shown before a key is saved (a provider only lists its models to a key holder). */
const KNOWN_MODELS: Record<Provider, { id: string; label: string }[]> = {
  gemini: [{ id: "gemini-3.8-flash", label: "Gemini 3.8 Flash" }],
  claude: [
    { id: "claude-haiku-5-5", label: "Claude Haiku 5.5 — fastest" },
    { id: "claude-sonnet-5-6", label: "Claude Sonnet 5.6" },
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
    { id: "claude-opus-5-6", label: "Claude Opus 5.6 — strongest" },
    { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
  ],
  openai: [
    { id: "gpt-5-mini", label: "GPT-5 mini" },
    { id: "gpt-5", label: "GPT-5" },
  ],
  xai: [
    { id: "grok-4-fast", label: "Grok 4 Fast" },
    { id: "grok-4", label: "Grok 4" },
  ],
  cli: [],
  codex: [],
};
const CLI_MODELS = [
  { id: "haiku", label: "Haiku — fastest" },
  { id: "sonnet", label: "Sonnet" },
  { id: "opus", label: "Opus — strongest, slowest" },
];

/** Personal Settings' sleep warning, read when the window asks for its view */
let sleepNote: string | null = null;
let sleepReadAt = 0;

/** The Claude CLI gets WhatsApp Edith's tools through its MCP server, one token per request. */
let toolHost: Promise<ToolHost> | null = null;
function withCliTools(cfg: AiConfig): AiConfig {
  if (cfg.provider !== "cli") return cfg;
  return {
    ...cfg,
    cliTools: async (tools, run) => {
      toolHost ??= startToolHost();
      const host = await toolHost;
      const token = host.add("request", run);
      const config = mcpConfigFor({ pipe: host.pipe, token, feature: "request", specs: tools, script: path.join(__dirname, "mcp.js") });
      return {
        config,
        allowed: allowedTools(tools),
        done: () => {
          host.remove(token);
          removeConfig(config);
        },
      };
    },
  };
}

async function withModel<T>(fn: (cfg: AiConfig) => Promise<T>): Promise<T> {
  try {
    return await fn(withCliTools(aiConfig()));
  } catch (e) {
    const s = getSettings().ai;
    if (!(e instanceof AiError && e.code === "ai_model") || s.model.trim()) throw e;
    const before = defaultModel(s.provider);
    await refreshModels(s.provider);
    if (defaultModel(s.provider) === before) throw e;
    return fn(withCliTools(aiConfig()));
  }
}

function registerIpc() {
  const cache = diskCache();

  handle(CH.status, fromWhatsApp, pageStatus);
  handle(CH.translateIn, fromWhatsApp, async (texts: string[]) => {
    const r = await withModel((cfg) => translateTexts(() => cfg, cache, getSettings().ai.myLanguage, texts.map(String)));
    return { translations: r.translations, failed: r.failed };
  });
  handle(CH.translateOut, fromWhatsApp, async (text: string, to: "their" | "mine", context: ChatContext) => {
    const s = getSettings().ai;
    return { text: await withModel((cfg) => translateOut(cfg, String(text), to === "mine" ? s.myLanguage : s.theirLanguage, context, me())) };
  });
  handle(CH.review, fromWhatsApp, async (text: string, context: ChatContext, translate: boolean): Promise<ReviewReply> => {
    const s = getSettings();
    const found = new Set<string>();
    const { r, out } = await withModel(async (cfg) => {
      const r = await review(cfg, String(text), context, me(), s.ai.myLanguage, clock(s.calendar.timeZone), SPECS, toolRunner(s, found), () => found);
      const out = translate && r.text.trim() ? await translateOut(cfg, r.text, s.ai.theirLanguage, context, me()) : r.text;
      return { r, out };
    });
    const attachments: ReviewReply["attachments"] = [];
    const skipped: string[] = [];
    for (const p of r.attachments) {
      const st = await stat(p).catch(() => null);
      if (!st || st.size > MAX_ATTACH) {
        skipped.push(path.basename(p));
        continue;
      }
      attachments.push({ name: path.basename(p), mime: MIME[ext(p)] ?? "application/octet-stream", data: new Uint8Array(await readFile(p)) });
    }
    return { text: out, attachments, applied: r.applied, skipped };
  });
  // AI conversation: the page runs the loop on the open chat; the state, the limit and the AI are here
  const conversations = new Conversations((title, body) => {
    // the e2e run doesn't put toasts on the screen
    if (process.env.WA_AI_FAKE_BASE || !Notification.isSupported()) return;
    const n = new Notification({ title, body });
    n.on("click", showMain);
    n.show();
  });
  const remembered = (chat: string): ConvForm => rememberedForm(getSettings().conversations, chat);
  registerSummary(conversations);
  handle(CH.convGet, fromWhatsApp, (chat: string) => ({ view: conversations.get(String(chat)), remembered: remembered(String(chat)), calendar: google.isSignedIn() }));
  handle(CH.convStart, fromWhatsApp, (chat: string, form: ConvForm, startedWithId: string): ConvView => {
    const name = String(chat).trim();
    const v = conversations.start(name, form, String(startedWithId ?? ""), google.isSignedIn());
    setSettings({ conversations: savedWith(getSettings().conversations, name, v.form) });
    return v;
  });
  handle(CH.convStop, fromWhatsApp, (chat: string, why: "user" | "took-over" | "error", detail?: string) => {
    conversations.stop(String(chat), why === "took-over" || why === "error" ? why : "user", String(detail ?? ""));
    return conversations.get(String(chat));
  });
  handle(CH.convNext, fromWhatsApp, async (chat: string, context: ChatContext, opening?: boolean): Promise<ConvDecision> => {
    const v = conversations.get(String(chat));
    if (!v || !conversations.mayReply(String(chat))) throw new Error("This AI conversation isn't running.");
    const s = getSettings();
    const calendar = google.isSignedIn();
    const d = await withModel((cfg) =>
      converse(cfg, { form: v.form, sent: v.sent, calendar, opening: !!opening }, context, me(), clock(s.calendar.timeZone), calendar ? CONVERSE_SPECS : [], toolRunner(s, new Set())),
    );
    // stopped while the AI was thinking: nothing to send
    if (!conversations.mayReply(String(chat))) throw new Error("This AI conversation isn't running.");
    return conversations.decided(String(chat), d);
  });
  handle(CH.convSent, fromWhatsApp, (chat: string, rowId: string) => conversations.sent(String(chat), String(rowId ?? "")));
  ipcMain.on(CH.openSettings, (e) => {
    if (e.sender === win?.webContents) openSettings();
  });
  ipcMain.on(CH.openAbout, (e) => {
    if (e.sender === win?.webContents) openAbout();
  });
  // the AI search button: the assistant's group, or Personal Settings at what still needs setting up
  handle(CH.aiSearch, fromWhatsApp, async () => {
    const st = getSettings();
    const aiReady = isLocalCli(st.ai.provider) || !!getSecret(keyName(st.ai.provider)) || !!process.env.WA_AI_FAKE_BASE;
    const a = st.assistant;
    if (!aiReady || !a.enabled || !a.name || !a.groupId) {
      openSettings(aiReady ? "assistant" : "ai");
      return { settings: true, name: a.name };
    }
    try {
      await reader.call("openChat", a.groupId);
      return { opened: true, name: a.name };
    } catch {
      // the page opens it from the chat list instead
      return { opened: false, name: a.name };
    }
  });
  ipcMain.on(CH.notificationClicked, (e) => {
    if (e.sender === win?.webContents) showMain();
  });
  // with notifications filtered, only a notification that was shown flashes the taskbar
  ipcMain.on(CH.notified, (e) => {
    if (e.sender === win?.webContents && filtering() && !win.isFocused()) win.flashFrame(true);
  });

  // Settings window
  const archiveView = () => {
    const a = currentArchive();
    if (!a) return null;
    // its size on disk: the database and SQLite's write-ahead files
    const size = ["", "-wal", "-shm"].reduce((n, x) => {
      try {
        return n + statSync(archiveFile() + x).size;
      } catch {
        return n;
      }
    }, 0);
    return { ...a.stats(), size, progress: sync.progress(), healedAt: Number(a.getKv("healedAt")) || null };
  };
  let grantsReadAt = 0;
  const view = () => ({
    settings: getSettings(),
    archive: archiveView(),
    archiveProblem,
    reading: reader.lastHealth ? (reader.healthy ? "ok" : "update") : "waiting",
    assistantStatus: assistant.status(),
    sleep: sleepNote,
    keys: { gemini: !!getSecret("geminiKey"), claude: !!getSecret("claudeKey"), openai: !!getSecret("openaiKey"), xai: !!getSecret("xaiKey"), cli: true },
    googleClient: !!google.client(),
    googleOwnClient: google.ownClient(),
    googleSignedIn: google.isSignedIn(),
    providers: PROVIDERS,
    version: app.getVersion(),
    dataFolder: app.getPath("userData"),
    update: updater.view(),
  });
  const changed = () => {
    win?.webContents.send(CH.settingsChanged);
    applyLoginItem();
    return view();
  };
  handle(CH.sGet, fromSettings, () => {
    // the power plan, read in the background at most once a minute (the window asks every few
    // seconds and shows it on the next ask)
    if (Date.now() - sleepReadAt > 60_000) {
      sleepReadAt = Date.now();
      void readSleep().then((s) => (sleepNote = sleepWarning(s)));
    }
    // "Gmail isn't allowed yet": ask Google what it grants now (at most once a minute; the next ask shows it)
    if (google.isSignedIn() && !getSettings().google.gmail && Date.now() - grantsReadAt > 60_000) {
      grantsReadAt = Date.now();
      void google.accessToken(true).catch(() => undefined);
    }
    return view();
  });
  handle(CH.sCliStatus, fromSettings, () => cliStatus());
  handle(CH.sCodexStatus, fromSettings, () => codexStatus());
  handle(CH.sCopyCliCmd, fromSettings, () => {
    clipboard.writeText(CLI_INSTALL);
    return true;
  });
  handle(CH.sOpenCliGuide, fromSettings, () => {
    void shell.openExternal(CLI_GUIDE);
    return true;
  });
  handle(CH.sArchiveDelete, fromSettings, () => {
    // the assistant's memory is its own file: 1.3.0's notes are moved into it before the archive goes
    memory.notes();
    // turned off first (closed), then the files deleted
    setSettings({ archive: { enabled: false } });
    openArchive();
    eraseArchive();
    void assistantStarted().catch(() => undefined);
    return changed();
  });
  handle(CH.sAssistantCreate, fromSettings, async () => {
    const r = await assistant.createGroup();
    if (!r.ok) throw new Error(r.why ?? "The group wasn't made.");
    return changed();
  });
  // the assistant's memory, as markdown: shown and edited in a dialog
  handle(CH.sMemoryGet, fromSettings, () => memory.markdown());
  handle(CH.sMemorySave, fromSettings, (md: string) => {
    if (typeof md !== "string") throw new Error("Nothing to save.");
    memory.setMarkdown(md);
    return memory.markdown();
  });
  // a chat's right-click menu › Always notify
  handle(CH.alwaysNotify, fromWhatsApp, (chat: string, on: boolean) => {
    const name = String(chat).trim();
    const always = getSettings().notifications.always.filter((c) => !sameChat(c, name));
    if (on && name) always.push(name);
    setSettings({ notifications: { always } });
    changed();
    return always;
  });
  handle(CH.sSet, fromSettings, (patch: Parameters<typeof setSettings>[0]) => {
    const wasOn = !!currentArchive();
    setSettings(patch);
    if (patch.archive) {
      openArchive();
      // just turned on: read what WhatsApp holds now
      if (!wasOn && currentArchive() && reader.healthy) void sync.catchUp().then(() => sync.history()).then(() => sync.phone()).catch(() => undefined);
    }
    if (patch.archive && ("phone" in patch.archive || "phoneQuarters" in patch.archive) && currentArchive() && reader.healthy) sync.phoneSettingChanged();
    if (patch.assistant || patch.archive) void assistantStarted().catch(() => undefined);
    return changed();
  });
  // the update check: by hand; the download runs on while the page shows how far it is
  handle(CH.sUpdateCheck, fromSettings, async () => {
    await updater.check(true);
    return view();
  });
  handle(CH.sUpdateInstall, fromSettings, () => {
    void updater.install();
    return view();
  });
  handle(CH.sUpdateLater, fromSettings, () => {
    updater.later();
    return view();
  });
  handle(CH.sUpdateSkip, fromSettings, () => {
    updater.skip();
    return view();
  });
  // Continue: the phone pass stops waiting (for the phone, or for WhatsApp's own pause) and asks again now
  handle(CH.sArchivePhoneContinue, fromSettings, async () => {
    if (currentArchive() && reader.healthy) await sync.continuePhone();
    return changed();
  });
  handle(CH.sSetKey, fromSettings, async (provider: Provider, key: string) => {
    setSecret(keyName(provider), key.trim() || null);
    if (key.trim()) await refreshModels(provider);
    return changed();
  });
  handle(CH.sListModels, fromSettings, (provider: Provider, key: string) => refreshModels(provider, key));
  handle(CH.sTestAi, fromSettings, async (provider: Provider, model: string, key: string) => {
    if (provider === "cli" && !process.env.WA_AI_FAKE_BASE) {
      const t0 = Date.now();
      await complete({ provider: "cli", model: model.trim(), base: PROVIDERS.cli.base, key: "", demo: false }, "", "Reply with the single word OK.", { timeoutMs: 60_000 });
      return `The Claude CLI${model.trim() ? ` (${model.trim()})` : ""} answered in ${((Date.now() - t0) / 1000).toFixed(1)} s.`;
    }
    if (provider === "codex" && !process.env.WA_AI_FAKE_BASE) {
      const t0 = Date.now();
      await complete({ provider: "codex", model: model.trim(), base: PROVIDERS.codex.base, key: "", demo: false }, "", "Reply with the single word OK.", { timeoutMs: 90_000 });
      return `The Codex CLI${model.trim() ? ` (${model.trim()})` : ""} answered in ${((Date.now() - t0) / 1000).toFixed(1)} s.`;
    }
    const k = key.trim() || getSecret(keyName(provider)) || (process.env.WA_AI_FAKE_BASE ? FAKE_KEY : "");
    if (!k) throw new Error(`Enter your ${PROVIDERS[provider].label} API key first.`);
    const cfg = {
      provider,
      model: model.trim() || (await refreshModels(provider, k)).recommended || defaultModel(provider),
      base: process.env.WA_AI_FAKE_BASE ?? PROVIDERS[provider].base,
      key: k,
      demo: !!process.env.WA_AI_FAKE_BASE,
    };
    const t0 = Date.now();
    await complete(cfg, "", "Reply with the single word OK.", { maxTokens: 50, timeoutMs: 30_000 });
    return `${PROVIDERS[provider].label} (${cfg.model}) answered in ${((Date.now() - t0) / 1000).toFixed(1)} s.`;
  });
  /** The user picks the client file (README: "Connecting Google Calendar and Contacts"). */
  const pickGoogleClient = async (): Promise<boolean> => {
    const r = await dialog.showOpenDialog(settingsWin!, {
      title: "Pick the Google client file (the OAuth client JSON downloaded from Google Cloud)",
      defaultPath: app.getPath("downloads"),
      filters: [{ name: "Google client file", extensions: ["json"] }],
      properties: ["openFile"],
    });
    if (r.canceled || !r.filePaths[0]) return false;
    google.importClient(readFileSync(r.filePaths[0], "utf8"));
    return true;
  };
  handle(CH.sImportGoogle, fromSettings, async () => {
    await pickGoogleClient();
    return view();
  });
  // a client file dropped on the Set up Google guide
  handle(CH.sImportGoogleText, fromSettings, (text: unknown) => {
    google.importClient(String(text ?? "").slice(0, 70_000));
    return view();
  });
  // the guide's pages: only these, by number
  handle(CH.sOpenGoogleStep, fromSettings, (n: unknown) => {
    const url = GOOGLE_SETUP_LINKS[Number(n)];
    if (!url) throw new Error("No such step.");
    void shell.openExternal(url);
    return true;
  });
  // no client file yet: ask for it first, then straight on to Google
  handle(CH.sGoogleSignIn, fromSettings, async () => {
    if (!google.client() && !(await pickGoogleClient())) return view();
    await google.signIn();
    return changed();
  });
  handle(CH.sGoogleSignOut, fromSettings, () => {
    google.signOut();
    return changed();
  });
  handle(CH.sAddFolder, fromSettings, async () => {
    const r = await dialog.showOpenDialog(settingsWin!, { title: "Folder to search for files", properties: ["openDirectory"] });
    if (!r.canceled && r.filePaths[0]) {
      const folders = [...new Set([...getSettings().files.folders, r.filePaths[0]])];
      setSettings({ files: { folders } });
    }
    return view();
  });
}

// ---- the update check (src/main/update.ts) -------------------------------------------------------

/** GitHub, or the end-to-end run's stand-in for it (which also never runs an installer) */
const updateFake = () => process.env.WA_AI_FAKE_BASE;
const UPDATE_HEADERS = { "user-agent": "WhatsApp-Edith" };

async function downloadTo(url: string, file: string, onBytes: (got: number) => void) {
  mkdirSync(path.dirname(file), { recursive: true });
  const r = await net.fetch(url, { headers: UPDATE_HEADERS });
  if (!r.ok || !r.body) throw new Error(`GitHub answered ${r.status}`);
  const out = createWriteStream(file);
  let got = 0;
  try {
    for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
      got += chunk.length;
      onBytes(got);
      if (!out.write(chunk)) await once(out, "drain");
    }
  } finally {
    await new Promise((done) => out.end(done));
  }
}

const updater = new Updater({
  version: app.getVersion(),
  get dir() {
    return path.join(app.getPath("temp"), "whatsapp-edith-update");
  },
  now: Date.now,
  settings: () => getSettings().update,
  save: (p) => void setSettings({ update: p }),
  latest: async () => {
    const r = await net.fetch(`${updateFake() ?? "https://api.github.com"}/repos/${REPO}/releases/latest`, { headers: { ...UPDATE_HEADERS, accept: "application/vnd.github+json" } });
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
    return r.json();
  },
  get origin() {
    return updateFake();
  },
  fetchFile: downloadTo,
  offer: () => openSettings("updates"),
  beforeInstall: () => google.keepBuiltInClient(),
  // the installer closes what is left of the app, installs, and opens the new version. --updated: without
  // it the installer stops at "WhatsApp Edith is running. Click OK to close it." when it gets there before
  // the app has quit (seen 31 Dec 2026)
  run: (file) => {
    if (updateFake()) return;
    spawn(file, ["--updated"], { detached: true, stdio: "ignore" }).unref();
    setTimeout(quit, 1500);
  },
});

/** Once a week: looked at shortly after the start and every 6 hours (a check that failed is tried again then). */
function watchForUpdates() {
  const look = () => {
    if (!PROBE && !updateFake() && updater.due()) void updater.check(false);
  };
  setTimeout(look, 60_000);
  setInterval(look, 6 * 3600 * 1000);
}

// ---- windows -------------------------------------------------------------------------------------

/** About: what the app is and how to use it (a page with nothing to press; Escape closes it). */
function openAbout() {
  if (aboutWin) {
    aboutWin.show();
    aboutWin.focus();
    return;
  }
  aboutWin = new BrowserWindow({
    width: 600,
    height: 760,
    parent: win ?? undefined,
    title: "About WhatsApp Edith",
    icon: asset("icon.png"),
    autoHideMenuBar: true,
    minimizable: false,
    maximizable: false,
    backgroundColor: "#f0f2f5",
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  aboutWin.setMenu(null);
  aboutWin.webContents.on("will-navigate", (e) => e.preventDefault());
  aboutWin.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  void aboutWin.loadFile(path.join(__dirname, "about.html"), { hash: app.getVersion() });
  aboutWin.on("closed", () => (aboutWin = null));
}

/** Personal Settings, at a section ("ai", "assistant") when one is given. */
function openSettings(section = "") {
  if (settingsWin) {
    settingsWin.show();
    settingsWin.focus();
    if (section) settingsWin.webContents.send(CH.sGoto, section);
    return;
  }
  settingsWin = new BrowserWindow({
    width: 720,
    height: 820,
    parent: win ?? undefined,
    title: "WhatsApp Edith — Personal Settings",
    icon: asset("icon.png"),
    autoHideMenuBar: true,
    backgroundColor: "#f0f2f5",
    webPreferences: { preload: path.join(__dirname, "preload-settings.js"), contextIsolation: true, sandbox: true },
  });
  settingsWin.setMenu(null);
  // nothing else ever loads in this window (a link or file dropped on it would get Settings' own access)
  settingsWin.webContents.on("will-navigate", (e) => e.preventDefault());
  settingsWin.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  void settingsWin.loadFile(path.join(__dirname, "settings.html"), section ? { hash: section } : undefined);
  settingsWin.on("closed", () => (settingsWin = null));
}

function setupSession() {
  const ses = session.fromPartition(PARTITION);
  ses.setUserAgent(CHROME_UA);
  ses.setSpellCheckerLanguages(["en-US", "he"].filter((l) => ses.availableSpellCheckerLanguages.includes(l)));
  const allowed = new Set(["media", "notifications", "clipboard-read", "clipboard-sanitized-write", "fullscreen", "display-capture", "mediaKeySystem", "speaker-selection"]);
  const trusted = (url: string) => url.startsWith(waOrigin) || (waOrigin === "null" && url.startsWith("file:"));
  ses.setPermissionRequestHandler((_wc, permission, cb, details) => cb(allowed.has(permission) && trusted(details.requestingUrl)));
  ses.setPermissionCheckHandler((_wc, permission, origin) => allowed.has(permission) && trusted(origin || ""));
  // screen sharing in a call: the system picker where there is one, else the whole first screen
  ses.setDisplayMediaRequestHandler(
    async (_req, cb) => {
      const sources = await desktopCapturer.getSources({ types: ["screen"] });
      cb(sources[0] ? { video: sources[0], audio: "loopback" } : {});
    },
    { useSystemPicker: true },
  );
}

// ---- AI summary: the schedule, the settings and the run (src/main/summary-run.ts) -----------------

const toast = (title: string, body: string) => {
  // the e2e run doesn't put toasts on the screen
  if (process.env.WA_AI_FAKE_BASE || !Notification.isSupported()) return;
  const n = new Notification({ title, body });
  n.on("click", showMain);
  n.show();
};

/** Outcomes that aren't failures: no notification. */
const QUIET = new Set(["Sent from another PC"]);

const groupDeps = () => ({ reader: sender, settings: getSettings, save: (p: Patch) => void setSettings(p) });

function registerSummary(conversations: Conversations) {
  const schedule = new SummarySchedule(
    { now: Date.now, conversationRunning: () => conversations.anyRunning(), pageReady: () => reader.healthy, rand: Math.random },
    () => getSettings().summary,
  );
  const view = async (): Promise<SummaryView> => {
    const st = getSettings();
    const s = st.summary;
    let groupProblem = "";
    let canCreate = false;
    if (s.target === "me") groupProblem = "";
    else if (s.target === "assistant") groupProblem = st.assistant.groupId ? "" : "Your AI assistant's group isn't set up yet: create it above.";
    else if (!reader.healthy) groupProblem = "WhatsApp isn't ready yet.";
    else {
      const f = await findOwnGroup(reader, s.groupName, s.groupId, "the summary").catch((e) => ({ ok: false as const, why: String(e?.message ?? e), missing: false }));
      if (!f.ok) {
        groupProblem = f.why;
        canCreate = !!f.missing;
      }
    }
    return { enabled: s.enabled, times: s.times, line: lastRunLine(s.lastRun, Date.now()), target: s.target, groupName: s.groupName, assistantName: st.assistant.groupId ? st.assistant.name : "", groupProblem, canCreate };
  };
  const finish = (r: SummaryOutcome) => {
    const s = getSettings().summary;
    const bookmarks = r.sent && r.bookmarks ? { ...s.bookmarks, ...r.bookmarks } : s.bookmarks;
    setSettings({ summary: { bookmarks, lastRun: { at: Date.now(), chats: r.sent ? r.chats : 0, ...(r.error ? { error: r.error } : {}) } } });
    schedule.finished();
    win?.webContents.send(CH.sumDone, r);
    settingsWin?.webContents.send(CH.sumDone, r);
    if (r.error && !QUIET.has(r.error)) toast("AI summary", `The summary wasn't sent: ${r.error}`);
  };
  const run = async () => {
    summaryBusy = true;
    let r: SummaryOutcome;
    try {
      r = await runSummary({
        ...groupDeps(),
        healthy: async () => (await reader.health()).ok || (await heal()),
        write: async (input) => {
          const s = getSettings();
          const ai = await withModel((cfg) => summarize(cfg, input, me(), s.ai.myLanguage, clock(s.calendar.timeZone)));
          return summaryMessages(input, ai);
        },
      });
    } catch (e) {
      r = { sent: false, chats: 0, error: e instanceof Error ? e.message : String(e) };
    } finally {
      summaryBusy = false;
    }
    finish(r);
  };

  setInterval(() => {
    if (!PROBE && schedule.tick() === "start") void run();
  }, 5000);

  // set up in Personal Settings, under the AI assistant
  handle(CH.sumGet, fromSettings, view);
  handle(CH.sumSave, fromSettings, async (enabled: boolean, times: number[], target: string, groupName: string): Promise<SummaryView> => {
    const t = (Array.isArray(times) ? times : []).map(Number);
    const bad = validateTimes(t);
    if (bad) throw new Error(bad);
    const name = String(groupName ?? "").trim() || "Summaries";
    if (/[{}]/.test(name) || name.length > 100) throw new Error("Choose another name for the group.");
    const s = getSettings().summary;
    const was = s.enabled;
    const to = target === "assistant" || target === "me" ? target : "group";
    // another name: look for the group again
    const moved = name !== s.groupName ? { groupId: "", descSet: "" } : {};
    setSettings({ summary: { enabled: !!enabled, times: [...t].sort((a, b) => a - b), target: to, groupName: name, ...moved } });
    if (enabled && !was) schedule.enabledNow();
    return view();
  });
  handle(CH.sumNow, fromSettings, () => {
    if (conversations.anyRunning()) throw new Error("Not now: an AI conversation is running.");
    if (!schedule.manual()) throw new Error("Not now: a summary is already running.");
    void run();
    return true;
  });
  handle(CH.sumCreateGroup, fromSettings, async (groupName: string) => {
    const name = String(groupName ?? "").trim() || "Summaries";
    if (/[{}]/.test(name) || name.length > 100) throw new Error("Choose another name for the group.");
    setSettings({ summary: { groupName: name, groupId: "", descSet: "" } });
    await createSummaryGroup(groupDeps());
    return view();
  });

  // the e2e run starts a scheduled run without waiting for the clock
  if (process.env.WA_AI_FAKE_BASE)
    (globalThis as Record<string, unknown>).__waaiSummary = {
      start: () => schedule.manual() && void run(),
    };
}

// ---- background reading (src/main/bg, src/preload/internals.ts) --------------------------------------

export const reader = new Reader(() => win?.webContents ?? null);

/** Sending on screen (src/preload/screensend.ts), when WhatsApp's own send broke. */
let screenReq = 0;
const screenWaits = new Map<number, (ok: boolean) => void>();
/** the chat each on-screen send is meant for: the page asks (screenConfirm) before it presses Send */
const screenMeant = new Map<number, string>();
function screenSend(chatName: string, text: string, chatId: string): Promise<boolean> {
  const wc = win?.webContents;
  if (!wc) return Promise.resolve(false);
  const id = ++screenReq;
  return new Promise((resolve) => {
    screenMeant.set(id, chatId);
    const timer = setTimeout(() => {
      screenWaits.delete(id);
      screenMeant.delete(id);
      resolve(false);
    }, 30_000);
    screenWaits.set(id, (ok) => {
      clearTimeout(timer);
      screenWaits.delete(id);
      screenMeant.delete(id);
      resolve(ok);
    });
    wc.send(CH.screenSend, id, chatName, text);
  });
}

// By id, read from WhatsApp itself: a chat found by its name on screen may be another group with that name.
handle(CH.screenConfirm, fromWhatsApp, async (id: number) => {
  const meant = screenMeant.get(Number(id));
  if (!meant) return false;
  return (await reader.call<string>("activeChat")) === meant;
});

/** The reader the assistant and the summary send through: WhatsApp's own send, else the screen. */
const sender = fallbackSender(reader, screenSend, (chatId) => {
  const s = getSettings();
  return chatId === s.assistant.groupId ? s.assistant.name : chatId === s.summary.groupId ? s.summary.groupName : "";
});

/** Self-healing (src/main/bg/selfheal.ts): at most once per WhatsApp version and app run. */
let healing: Promise<boolean> | null = null;
let healTriedFor: string | null = null;
function heal(): Promise<boolean> {
  const version = reader.lastHealth?.version ?? "";
  if (healing) return healing;
  if (healTriedFor === version) return Promise.resolve(false);
  healTriedFor = version;
  healing = healReading({
    reader,
    archive: currentArchive,
    ask: (prompt) => withModel((cfg) => completeJson(cfg, selfhealSystem(), prompt, { timeoutMs: 120_000 })),
    target: () => healTarget(reader, getSettings()),
    screenSend,
    notify: (m) => toast("WhatsApp Edith", m),
    saveMap,
  })
    .then((r) => {
      // skipped (not signed in, nothing to check with): tried again later, not counted as tried
      if (r === "skipped") healTriedFor = null;
      // healed: what came while reading was broken is fetched, and questions asked meanwhile answered
      if (r === "healed")
        void (currentArchive() ? sync.catchUp() : Promise.resolve())
          .then(() => assistantStarted())
          .catch(() => undefined);
      return r === "healed";
    })
    .catch(() => false)
    .finally(() => (healing = null));
  return healing;
}
/** something else is using WhatsApp (a summary or an AI conversation): history reading waits */
let summaryBusy = false;
/** The phone pass's diary, in the data folder: what it did with each chat (counts and kinds only), for
 *  finding out why it stopped or ended. Starts again past 2 MB. */
function phoneLog(entry: Record<string, unknown>) {
  try {
    const file = path.join(app.getPath("userData"), process.env.WA_AI_PHONE_DRY ? "phone-pass-dry.log" : "phone-pass.log");
    if (existsSync(file) && statSync(file).size > 2_000_000) rmSync(file);
    appendFileSync(file, JSON.stringify(entry) + "\n");
  } catch {
    // the diary is a help, never a reason to stop
  }
}
export const sync = new ArchiveSync(reader, currentArchive, { busy: () => summaryBusy, phoneOn: () => getSettings().archive.phone, quarters: () => getSettings().archive.phoneQuarters, log: phoneLog, dry: !!process.env.WA_AI_PHONE_DRY });
/** The assistant's memory: a markdown document, encrypted on disk with Windows' protection for this
 *  app (like the API keys); shown and edited in Personal Settings. */
const memoryFile = () => path.join(app.getPath("userData"), "assistant-memory.md.enc");
export const memory = new Memory(
  {
    read: () => (existsSync(memoryFile()) ? safeStorage.decryptString(readFileSync(memoryFile())) : null),
    write: (md) => {
      writeFileSync(`${memoryFile()}.tmp`, safeStorage.encryptString(md));
      renameSync(`${memoryFile()}.tmp`, memoryFile());
    },
  },
  () => botName(getSettings().assistant.name),
  () => currentArchive()?.notes() ?? null,
);

export const assistant = new Assistant({
  memory: () => memory,
  log: (e) => phoneLog({ at: new Date().toISOString(), ...e }),
  reader: sender,
  archive: currentArchive,
  settings: getSettings,
  save: (p) => {
    setSettings(p);
    settingsWin?.webContents.send(CH.settingsChanged);
    // the page draws the assistant's answers in its group differently: it needs the name and group
    if (p.assistant && ("name" in p.assistant || "groupId" in p.assistant || "enabled" in p.assistant)) win?.webContents.send(CH.settingsChanged);
  },
  ask: async (input, run) => (await withModel((cfg) => answerQuestion(cfg, input, assistantSpecs(input.search), run))).answer,
  healthy: () => reader.healthy,
  // the ai_summary tool: the AI summary as the schedule writes it
  summarize: async (input) => {
    const s = getSettings();
    const ai = await withModel((cfg) => summarize(cfg, input, me(), s.ai.myLanguage, clock(s.calendar.timeZone)));
    return summaryMessages(input, ai);
  },
});
reader.on((e) => {
  if (!PROBE) assistant.onEvent(e);
});

/** The assistant: find its group, then answer what was asked while this PC was off. */
async function assistantStarted() {
  if (!getSettings().assistant.enabled || !reader.healthy) return;
  const g = await assistant.findGroup();
  if (g.ok) await assistant.catchUpQuestions();
}

/** After each page load: wait for WhatsApp, then catch up and (once) read the history. */
async function readingStarted() {
  const stored = currentArchive()?.getMap();
  await reader.inject(stored && safeMap(stored) ? stored : loadMap());
  const h = await reader.ready();
  phoneLog({ at: new Date().toISOString(), startup: "whatsapp loaded", ok: h.ok, problems: h.problems });
  // WhatsApp loaded but reads wrong: work out its new format
  if (PROBE) return;
  if (!h.ok && (h.problems.includes("require") || !(await heal()))) return;
  // the chat list fills in over the first seconds: catch up on it once it is there
  // (and not always in one go: it is waited for until it holds still and is about as long as what is kept)
  const listed = await chatListSettled(async () => (await reader.call<BgChat[]>("chats")).length, { known: currentArchive()?.chatCount() ?? 0 });
  phoneLog({ at: new Date().toISOString(), startup: "chat list there", chats: listed });
  if (currentArchive()) await sync.catchUp();
  phoneLog({ at: new Date().toISOString(), startup: "caught up" });
  // the assistant works with AI search off too: its group is found and missed questions answered either way
  await assistantStarted().catch((e) => console.error("assistant:", e));
  phoneLog({ at: new Date().toISOString(), startup: "assistant started" });
  if (!currentArchive()) return;
  await sync.history();
  phoneLog({ at: new Date().toISOString(), startup: "history read", phoneOn: getSettings().archive.phone });
  // then each chat's older messages from his phone (in the background, for hours: not awaited further)
  void sync.phone().catch((e) => console.error("older from the phone:", e));
}

/** why the archive couldn't be opened, for Personal Settings */
let archiveProblem = "";
function openArchive() {
  if (PROBE) return;
  const s = getSettings().archive;
  archiveProblem = "";
  try {
    // AI search keeps and searches every chat (1.3.0's "left out" list is no longer used)
    applyArchive(s.enabled, []);
  } catch (e) {
    archiveProblem = e instanceof Error ? e.message : String(e);
    console.error("archive:", e);
  }
  if (currentArchive()) sync.start();
  else sync.stop();
}

function startReading(wc: WebContents) {
  openArchive();
  wc.on("did-finish-load", () => void readingStarted().catch((e) => console.error("reading:", e)));
  ipcMain.on(CH.screenSent, (e, id: number, ok: boolean) => {
    if (e.sender === win?.webContents) screenWaits.get(Number(id))?.(!!ok);
  });
  ipcMain.on(CH.bgEvent, (e, data) => {
    if (e.sender === win?.webContents && e.senderFrame === e.sender.mainFrame) reader.relay(data);
  });
  // WhatsApp can change under a page that stays open: check the reading every 15 minutes
  setInterval(() => {
    if (!reader.lastHealth || healing) return;
    void reader
      .health()
      .then((h) => !h.ok && !h.problems.includes("require") && heal())
      .catch(() => undefined);
  }, 15 * 60_000);
}

function createMain() {
  const b = loadBounds();
  win = new BrowserWindow({
    width: b.width,
    height: b.height,
    x: b.x,
    y: b.y,
    minWidth: 760,
    minHeight: 500,
    title: "WhatsApp Edith",
    icon: asset("icon.png"),
    autoHideMenuBar: true,
    backgroundColor: "#f0f2f5",
    show: !process.argv.includes("--hidden"),
    webPreferences: {
      partition: PARTITION,
      preload: path.join(__dirname, "preload-whatsapp.js"),
      contextIsolation: true,
      sandbox: true,
      spellcheck: true,
      // hidden in the tray, WhatsApp must still notice a dropped connection and retry
      backgroundThrottling: false,
    },
  });
  if (b.maximized) win.maximize();
  const wc = win.webContents;
  watchConnection(wc);
  startReading(wc);
  void win.loadURL(WA_URL);

  // links open in the browser
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  wc.on("will-navigate", (e, url) => {
    if (!url.startsWith(waOrigin) && /^https?:/i.test(url)) {
      e.preventDefault();
      void shell.openExternal(url);
    }
  });

  // unread count from the title ("(3) WhatsApp")
  let unread = 0;
  win.on("page-title-updated", (e, title) => {
    e.preventDefault();
    const n = Number(/^\((\d+)\)/.exec(title)?.[1] ?? 0);
    win?.setTitle(n ? `(${n}) WhatsApp Edith` : "WhatsApp Edith");
    if (n > unread && win && !win.isFocused() && !filtering()) win.flashFrame(true);
    unread = n;
    tray?.setToolTip(n ? `WhatsApp Edith — ${n} unread` : "WhatsApp Edith");
    win?.setOverlayIcon(n ? nativeImage.createFromPath(asset("badge.png")) : null, n ? `${n} unread` : "");
  });
  win.on("focus", () => win?.flashFrame(false));

  // right-click: spelling suggestions and clipboard
  wc.on("context-menu", (_e, p) => {
    const items: Electron.MenuItemConstructorOptions[] = [];
    for (const s of p.dictionarySuggestions.slice(0, 6)) items.push({ label: s, click: () => wc.replaceMisspelling(s) });
    if (p.misspelledWord) {
      items.push({ label: "Add to dictionary", click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) });
      items.push({ type: "separator" });
    }
    if (p.isEditable) items.push({ role: "cut", enabled: p.editFlags.canCut }, { role: "copy", enabled: p.editFlags.canCopy }, { role: "paste" }, { role: "selectAll" });
    else if (p.selectionText) items.push({ role: "copy" });
    if (p.linkURL && /^https?:/i.test(p.linkURL)) items.push({ type: "separator" }, { label: "Open link in browser", click: () => void shell.openExternal(p.linkURL) });
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win! });
  });

  wc.on("render-process-gone", (_e, d) => {
    if (d.reason !== "clean-exit") setTimeout(() => win?.reload(), 1000);
  });

  win.on("close", (e) => {
    saveBounds();
    if (!quitting && getSettings().app.closeToTray) {
      e.preventDefault();
      win?.hide();
    }
  });
  win.on("closed", () => (win = null));
}

// ---- staying connected: reload WhatsApp when its connection stays down (see connection.ts) ---------

function watchConnection(wc: WebContents) {
  // the e2e stand-in page has no connection to watch
  if (!waOrigin.startsWith("https:")) return;
  const watch = new ConnectionWatch(Date.now());
  const dbg = wc.debugger;
  const attach = () => {
    if (dbg.isAttached()) return true;
    try {
      dbg.attach("1.3");
    } catch {
      return false;
    }
    // sockets seen before (re)attaching are unknown: count from now, so at most one needless reload
    watch.loading(Date.now());
    // only socket events are wanted: keep no response bodies
    dbg.sendCommand("Network.enable", { maxTotalBufferSize: 0, maxResourceBufferSize: 0 }).catch(() => dbg.detach());
    return true;
  };
  dbg.on("message", (_e, method, p) => {
    if (method === "Network.webSocketCreated") watch.created(p.requestId, p.url);
    else if (method === "Network.webSocketHandshakeResponseReceived") watch.opened(p.requestId);
    else if (method === "Network.webSocketClosed") watch.closed(p.requestId, Date.now());
  });
  wc.on("did-start-navigation", (e) => {
    if (e.isMainFrame && !e.isSameDocument) watch.loading(Date.now());
  });
  powerMonitor.on("resume", () => watch.wake());
  let wasOnline = net.isOnline();
  const timer = setInterval(() => {
    const online = net.isOnline();
    if (online && !wasOnline) watch.wake();
    wasOnline = online;
    if (attach() && watch.shouldReload(Date.now(), online)) {
      console.log("WhatsApp has been disconnected for a while: reloading it");
      void wc.loadURL(WA_URL);
    }
  }, 5000);
  wc.once("destroyed", () => clearInterval(timer));
  attach();
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(asset("tray.png")));
  tray.setToolTip("WhatsApp Edith");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Open WhatsApp Edith", click: showMain },
      { label: "Personal Settings…", click: () => openSettings() },
      { label: "About", click: openAbout },
      { type: "separator" },
      { label: "Quit", click: quit },
    ]),
  );
  tray.on("click", showMain);
}

function quit() {
  quitting = true;
  app.quit();
}

function createMenu() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: "&WhatsApp Edith",
        submenu: [
          { label: "Personal Settings…", accelerator: "CmdOrCtrl+,", click: () => openSettings() },
          { type: "separator" },
          { label: "Reload", accelerator: "F5", click: () => win?.reload() },
          { label: "Open data folder", click: () => void shell.openPath(app.getPath("userData")) },
          { type: "separator" },
          { label: "Quit", accelerator: "CmdOrCtrl+Q", click: quit },
        ],
      },
      // no "&" mnemonic: Alt+E is Back
      {
        label: "Edit",
        submenu: [{ role: "undo" }, { role: "redo" }, { type: "separator" }, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }],
      },
      {
        label: "&View",
        submenu: [{ role: "zoomIn" }, { role: "zoomOut" }, { role: "resetZoom" }, { type: "separator" }, { role: "togglefullscreen" }, { role: "toggleDevTools" }],
      },
      {
        label: "&Help",
        submenu: [
          {
            label: "About WhatsApp Edith",
            click: openAbout,
          },
        ],
      },
    ]),
  );
}

/** The taskbar button's right-click menu: "Quit WhatsApp Edith" (closing the window only hides it to the tray). */
function applyTaskbarMenu() {
  // only the installed app: a development run shares its taskbar identity and would point it at electron.exe
  if (process.platform !== "win32" || !app.isPackaged) return;
  app.setUserTasks([
    { program: process.execPath, arguments: QUIT_ARG, iconPath: process.execPath, iconIndex: 0, title: "Quit WhatsApp Edith", description: "Close WhatsApp Edith completely (closing the window keeps it in the tray)" },
  ]);
}

function applyLoginItem() {
  if (!app.isPackaged) return;
  app.setLoginItemSettings({ openAtLogin: getSettings().app.startAtLogin, args: ["--hidden"] });
}

app.on("before-quit", () => (quitting = true));
app.on("window-all-closed", () => app.quit());

app.whenReady().then(async () => {
  if (process.env.WA_AI_FAKE === "1") process.env.WA_AI_FAKE_BASE = await startFake();
  registerIpc();
  const ai = getSettings().ai;
  if (getSecret(keyName(ai.provider)) && Date.now() - ai.modelsCheckedAt > DAY) refreshModels(ai.provider).catch(() => undefined);
  setupSession();
  createMenu();
  createMain();
  createTray();
  applyLoginItem();
  applyTaskbarMenu();
  watchForUpdates();
});
