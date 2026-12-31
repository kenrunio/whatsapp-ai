// Settings (settings.json) and secrets (secrets.json, each value encrypted with Windows DPAPI via
// safeStorage) in the app's data folder, %APPDATA%\WhatsApp Edith.

import type { ConvForm } from "../shared/conversation";
import { app, safeStorage } from "electron";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import path from "node:path";

import { AiConfig } from "./ai/client";
import type { NotifySettings } from "../shared/notify";
import { SUMMARY_DEFAULTS, type SummarySettings } from "../shared/summary";
import { AiError, PROVIDERS, Provider, isLocalCli } from "./ai/provider";
import type { UpdateSettings } from "./update";

export interface Settings {
  ai: {
    provider: Provider;
    /** "" = the recommended model (below) */
    model: string;
    /** per provider: the best model the key can use, asked from the provider (models/fetchModels) */
    recommended: Record<Provider, string>;
    /** when that list was last asked (epoch ms) */
    modelsCheckedAt: number;
    /** the language the user writes and reads in */
    myLanguage: string;
    /** the language his messages are translated into */
    theirLanguage: string;
    /** how the AI refers to the user ("me") */
    myName: string;
    /** grammatical gender of "me" in Hebrew; "" = not set */
    myGender: "" | "male" | "female";
  };
  calendar: {
    timeZone: string;
    /** 0 = Sunday */
    workDays: number[];
    /** minutes after midnight */
    workStart: number;
    workEnd: number;
    meetingMinutes: number;
    gapMinutes: number;
  };
  files: {
    /** where {find a picture of…} looks */
    folders: string[];
  };
  app: {
    closeToTray: boolean;
    startAtLogin: boolean;
  };
  /** Windows notifications on this PC, on top of WhatsApp's own settings (shared/notify.ts) */
  notifications: NotifySettings;
  google: {
    /** the signed-in account, "" = none */
    email: string;
    /** Google grants Gmail (read-only): sign-ins before 1.4.0 didn't ask for it; checked each time
     *  the access is renewed */
    gmail: boolean;
  };
  /** AI conversation: the form last started in each chat (to fill the form in again) */
  conversations: {
    forms: Record<string, Omit<ConvForm, "standing">>;
    /** the standing instructions, the same for every chat */
    standing: string;
  };
  /** AI summary: the schedule, each chat's bookmark and the last run (shared/summary.ts) */
  summary: SummarySettings;
  /** the encrypted WhatsApp archive (src/main/archive): off until he turns it on */
  archive: {
    enabled: boolean;
    /** chat ids left out of search */
    excluded: string[];
    /** get older messages from his phone: his to turn on (off by default: it takes hours and the phone shows
     *  a notification for each batch); off again when the history goes back far enough; on again carries on */
    phone: boolean;
    /** how many quarters back that goes: 2, 4 (default), 6, 8, 10 or 12 (Kenny, 21 December 2026: beyond a
     *  year or so it isn't relevant for searching and makes the search space too broad) */
    phoneQuarters: number;
  };
  /** the AI assistant in a WhatsApp group of his own (src/main/assistant) */
  assistant: {
    enabled: boolean;
    /** the group's name = the assistant's name ("" = not set) */
    name: string;
    /** the group, once found (renames are followed) */
    groupId: string;
    /** answer from this PC (only one PC should answer) */
    answerHere: boolean;
    /** ids of the answers sent (the newest 300) */
    answered: string[];
    /** the name the group's description was last set for */
    descSet: string;
    /** the time of the last question handled (ms): catch-up starts after it */
    lastT: number;
  };
  /** the weekly check for a new version (src/main/update.ts) */
  update: UpdateSettings;
}

export function defaultSettings(home = app.getPath("home")): Settings {
  return {
    ai: { provider: "gemini", model: "", recommended: { gemini: "", claude: "", openai: "", xai: "", cli: "", codex: "" }, modelsCheckedAt: 0, myLanguage: "English", theirLanguage: "Hebrew", myName: "", myGender: "" },
    calendar: { timeZone: "Asia/Jerusalem", workDays: [0, 1, 2, 3, 4], workStart: 8 * 60, workEnd: 18 * 60, meetingMinutes: 45, gapMinutes: 15 },
    files: {
      folders: ["Pictures", "Desktop", "Documents", "Downloads", "My Drive"].map((f) => path.join(home, f)).filter((f) => existsSync(f)),
    },
    app: { closeToTray: true, startAtLogin: false },
    notifications: { blockGroups: false, allowPinnedGroups: true, allowMentions: true, blockPersonal: false, allowPinnedPersonal: true, always: [] },
    google: { email: "", gmail: false },
    conversations: { forms: {}, standing: "" },
    summary: structuredClone(SUMMARY_DEFAULTS),
    archive: { enabled: false, excluded: [], phone: false, phoneQuarters: 4 },
    assistant: { enabled: false, name: "Edith", groupId: "", answerHere: true, answered: [], descSet: "", lastT: 0 },
    update: { auto: true, checkedAt: 0, skipped: "" },
  };
}

export type Patch = { [K in keyof Settings]?: Partial<Settings[K]> };

/** Saved values over the defaults, section by section (a new setting gets its default). */
export function mergeSettings(base: Settings, patch: Patch): Settings {
  const out = structuredClone(base) as unknown as Record<string, Record<string, unknown>>;
  for (const [section, values] of Object.entries(patch ?? {})) {
    if (!(section in out) || !values || typeof values !== "object") continue;
    for (const [k, v] of Object.entries(values)) {
      if (k in out[section] && v !== undefined) out[section][k] = v;
    }
  }
  return out as unknown as Settings;
}

const file = (name: string) => path.join(app.getPath("userData"), name);

function readJson(name: string): Record<string, unknown> {
  try {
    return JSON.parse(readFileSync(file(name), "utf8"));
  } catch {
    return {};
  }
}

/** Write via a temp file, so a crash mid-write never leaves half a file. */
function writeJson(name: string, value: unknown) {
  const p = file(name);
  writeFileSync(`${p}.tmp`, JSON.stringify(value, null, 2));
  renameSync(`${p}.tmp`, p);
}

let cache: Settings | null = null;

export function getSettings(): Settings {
  cache ??= mergeSettings(defaultSettings(), readJson("settings.json") as Patch);
  return cache;
}

export function setSettings(patch: Patch): Settings {
  cache = mergeSettings(getSettings(), patch);
  writeJson("settings.json", cache);
  return cache;
}

// ---- secrets ------------------------------------------------------------------------------------

export type SecretName = "geminiKey" | "claudeKey" | "openaiKey" | "xaiKey" | "googleClient" | "googleRefreshToken" | "archiveKey";

export function getSecret(name: SecretName): string | null {
  const v = readJson("secrets.json")[name];
  if (typeof v !== "string" || !safeStorage.isEncryptionAvailable()) return null;
  try {
    return safeStorage.decryptString(Buffer.from(v, "base64"));
  } catch {
    return null;
  }
}

export function setSecret(name: SecretName, value: string | null) {
  const all = readJson("secrets.json");
  if (value === null || value === "") delete all[name];
  else {
    if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows can't encrypt secrets for this app right now.");
    all[name] = safeStorage.encryptString(value).toString("base64");
  }
  writeJson("secrets.json", all);
}

export const keyName = (p: Provider): SecretName => (p === "gemini" ? "geminiKey" : p === "openai" ? "openaiKey" : p === "xai" ? "xaiKey" : "claudeKey");

/** The archive's key: 32 random bytes, made the first time and kept with the other secrets. With an
 *  archive already on disk a key that can't be read is never replaced: that would lose it for good. */
export function archiveKey(archiveExists: boolean): Buffer {
  const have = getSecret("archiveKey");
  if (have && /^[0-9a-f]{64}$/.test(have)) return Buffer.from(have, "hex");
  if (archiveExists) throw new Error("AI search's key can't be read (Windows' protection for this app's secrets changed?). What it kept is left untouched; delete it in Personal Settings to start again.");
  const k = randomBytes(32);
  setSecret("archiveKey", k.toString("hex"));
  return k;
}

/** Is the chosen AI ready to use (a key where one is needed)? */
export const aiReady = (p: Provider) => isLocalCli(p) || !!getSecret(keyName(p));

// ---- the AI config every call uses --------------------------------------------------------------

/** Tests / demo: WA_AI_FAKE_BASE points at the built-in fake model (ai/fake.ts). */
/** The model used when none is chosen: the provider's recommendation for this key, else the built-in default. */
export const defaultModel = (p: Provider) => getSettings().ai.recommended[p] || PROVIDERS[p].defaultModel;

export function aiConfig(): AiConfig {
  const s = getSettings().ai;
  const model = s.model.trim() || defaultModel(s.provider);
  const fake = process.env.WA_AI_FAKE_BASE;
  if (fake) return { provider: s.provider, model, base: fake, key: "demo-ai-key", demo: true };
  if (isLocalCli(s.provider)) return { provider: s.provider, model: s.model.trim(), base: PROVIDERS[s.provider].base, key: "", demo: false };
  const key = getSecret(keyName(s.provider));
  if (!key) throw new AiError("ai_not_configured", `Set up the AI first: add your ${PROVIDERS[s.provider].label} API key in Personal Settings.`);
  return { provider: s.provider, model, base: PROVIDERS[s.provider].base, key, demo: false };
}
