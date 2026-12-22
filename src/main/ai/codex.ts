// The Codex CLI on this computer as the AI (Personal Settings › AI › ChatGPT (Codex CLI)): OpenAI's
// command-line agent, signed in with his ChatGPT account, so no API key. One `codex exec` run per request:
// nothing kept (--ephemeral), none of his own Codex settings, rules, plugins or MCP servers
// (--ignore-user-config, --ignore-rules), in an empty folder made for the run, read-only.
//
// Codex is a coding agent: it can run commands, read files, browse and drive apps. Here all of that is
// switched off (CODEX_OFF): with its command host off it could neither run a command nor read a file
// (tried on 0.167 and 0.179, 22 December 2026). It gets none of WhatsApp Edith's tools through Codex
// either (in `exec` an MCP tool call waits for an approval nobody can give): a request that needs tools
// asks for them in its reply and they run here (src/main/ai/textloop.ts).
//
// The prompt goes in on stdin; the answer is the file Codex writes its last message to.

import { execFile, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { AiError, CompleteOpts, JSON_ONLY } from "./provider";

/** Codex's own tools and extras, all off. Only those the installed Codex lists are passed: it refuses a
 *  feature name it doesn't know. */
export const CODEX_OFF = [
  "shell_tool",
  "unified_exec",
  "code_mode_host",
  "apps",
  "plugins",
  "image_generation",
  "view_image",
  "browser_use",
  "browser_use_external",
  "computer_use",
  "in_app_browser",
  "multi_agent",
  "multi_agent_v2",
  "goals",
  "hooks",
  "memories",
  "tool_suggest",
  "sleep_tool",
];

/** Windows allows about 32,000 characters on a command line: longer instructions go in front of the prompt. */
const SYSTEM_ON_COMMAND_LINE = 12_000;

/** The feature names in `codex features list` (name, stage, on/off per line); removed ones can't be set. */
export function parseFeatures(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^([a-z0-9_]+)\s+(.+?)\s+(true|false)\s*$/.exec(line);
    if (m && m[2].trim() !== "removed") out.push(m[1]);
  }
  return out;
}

export interface CodexArgs {
  system: string;
  /** "" = Codex's own default */
  model: string;
  /** the empty folder it runs in */
  dir: string;
  /** the file it writes its answer to */
  out: string;
  /** the features this Codex knows */
  known: string[];
}

/** A TOML basic string (JSON's escapes are TOML's). */
const toml = (s: string) => JSON.stringify(s);

export function codexArgs(o: CodexArgs): string[] {
  const a = ["exec", "--ephemeral", "--ignore-user-config", "--ignore-rules", "--skip-git-repo-check", "--color", "never", "--json", "-s", "read-only", "-C", o.dir, "-o", o.out];
  for (const f of CODEX_OFF) if (o.known.includes(f)) a.push("-c", `features.${f}=false`);
  a.push("-c", 'web_search="disabled"');
  if (o.system && o.system.length <= SYSTEM_ON_COMMAND_LINE) a.push("-c", `developer_instructions=${toml(o.system)}`);
  if (o.model.trim()) a.push("-m", o.model.trim());
  a.push("-");
  return a;
}

const featuresOf = new Map<string, string[]>();
/** What this Codex can switch off (asked once per codex.exe, by its path and date). */
function knownFeatures(exe: string, pre: string[], env: NodeJS.ProcessEnv): Promise<string[]> {
  let key = exe + pre.join("|");
  try {
    key += statSync(exe).mtimeMs;
  } catch {
    // not a file here (a command on the PATH): by its name
  }
  const had = featuresOf.get(key);
  if (had) return Promise.resolve(had);
  return new Promise((resolve) =>
    execFile(exe, [...pre, "features", "list"], { windowsHide: true, timeout: 20_000, env }, (err, out) => {
      const list = err ? [] : parseFeatures(String(out));
      if (list.length) featuresOf.set(key, list);
      resolve(list);
    }),
  );
}

/** Codex's own words for what went wrong, from its event lines (the message is often JSON inside JSON). */
function errorIn(stdout: string): string {
  let msg = "";
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.includes('"error"')) continue;
    try {
      const j = JSON.parse(line);
      const m = j?.type === "error" ? j.message : j?.type === "turn.failed" ? j.error?.message : undefined;
      if (typeof m !== "string") continue;
      msg = m;
      try {
        const inner = JSON.parse(m);
        if (typeof inner?.error?.message === "string") msg = inner.error.message;
      } catch {
        // plain text
      }
    } catch {
      // not an event line
    }
  }
  return msg;
}

export interface CodexOpts {
  system: string;
  model: string;
  /** tests: arguments before Codex's own (a script for node), and its environment */
  pre?: string[];
  env?: Record<string, string>;
}

const NOT_THERE = (exe: string) => new AiError("ai_cli", `Couldn't start the Codex CLI (${exe}). Is the ChatGPT desktop app (Codex) installed?`);

/** Run Codex once. `exe` is codex.exe (see findCodex). */
export async function runCodex(exe: string, o: CodexOpts, prompt: string, opts: CompleteOpts = {}): Promise<string> {
  const system = opts.json ? `${o.system}\n\n${JSON_ONLY}` : o.system;
  const pre = o.pre ?? [];
  const env = { ...process.env, ...o.env };
  if (!pre.length && path.isAbsolute(exe) && !existsSync(exe)) throw NOT_THERE(exe);
  const known = await knownFeatures(exe, pre, env);
  const dir = mkdtempSync(path.join(os.tmpdir(), "waai-codex-"));
  const out = path.join(dir, "answer.txt");
  const args = [...pre, ...codexArgs({ system, model: o.model, dir, out, known })];
  // instructions too long for the command line lead the prompt
  const input = system && system.length > SYSTEM_ON_COMMAND_LINE ? `${system}\n\n${prompt}` : prompt;
  const timeout = opts.timeoutMs ?? 180_000;
  try {
    return await new Promise<string>((resolve, reject) => {
      let p;
      try {
        p = spawn(exe, args, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env, cwd: dir });
      } catch {
        return reject(NOT_THERE(exe));
      }
      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => {
        p.kill();
        reject(new AiError("ai_timeout", "The Codex CLI took too long to answer. Try again."));
      }, timeout);
      p.stdout.on("data", (d) => (stdout += d));
      p.stderr.on("data", (d) => (stderr += d));
      p.on("error", () => {
        clearTimeout(timer);
        reject(NOT_THERE(exe));
      });
      p.on("close", (code) => {
        clearTimeout(timer);
        let text = "";
        try {
          text = readFileSync(out, "utf8").trim();
        } catch {
          // no answer file
        }
        const said = errorIn(stdout);
        if (said) return reject(new AiError("ai_error", `Codex: ${said.slice(0, 300)}`));
        if (/not logged in|codex login|sign in|unauthorized|401/i.test(stderr) && !text) return reject(new AiError("ai_cli", "The Codex CLI isn't signed in: open the ChatGPT desktop app (Codex) and sign in, then try again."));
        if (code && !text) return reject(new AiError("ai_cli", `The Codex CLI stopped (code ${code})${stderr.trim() ? `: ${stderr.trim().slice(0, 200)}` : ""}.`));
        if (!text) return reject(new AiError("ai_empty", "The Codex CLI returned an empty answer."));
        resolve(text);
      });
      // a CLI that exits before reading a long prompt makes this write fail: "close" reports what went wrong
      p.stdin.on("error", () => undefined);
      p.stdin.end(input);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Where Codex is: on the PATH, where npm puts it, or where the ChatGPT desktop app keeps its own (the
 *  newest of those: the app leaves older ones beside it, and an old one is refused by OpenAI's servers). */
export function findCodex(env: Record<string, string | undefined> = process.env): string | null {
  for (const d of (env.PATH ?? env.Path ?? "").split(path.delimiter).filter(Boolean)) {
    const p = path.join(d, "codex.exe");
    if (existsSync(p)) return p;
  }
  if (env.APPDATA) {
    const vendor = path.join(env.APPDATA, "npm", "node_modules", "@openai", "codex", "vendor");
    try {
      for (const arch of readdirSync(vendor)) {
        const p = path.join(vendor, arch, "codex", "codex.exe");
        if (existsSync(p)) return p;
      }
    } catch {
      // not installed with npm
    }
  }
  if (env.LOCALAPPDATA) {
    const bin = path.join(env.LOCALAPPDATA, "OpenAI", "Codex", "bin");
    const found: { p: string; at: number }[] = [];
    const add = (p: string) => {
      try {
        found.push({ p, at: statSync(p).mtimeMs });
      } catch {
        // not there
      }
    };
    add(path.join(bin, "codex.exe"));
    try {
      for (const d of readdirSync(bin)) add(path.join(bin, d, "codex.exe"));
    } catch {
      // no desktop app
    }
    found.sort((a, b) => b.at - a.at);
    if (found.length) return found[0].p;
  }
  return null;
}

/** For Personal Settings: where Codex is, and its version. */
export function codexStatus(): Promise<{ path: string | null; version: string }> {
  const exe = findCodex();
  if (!exe) return Promise.resolve({ path: null, version: "" });
  return new Promise((resolve) =>
    execFile(exe, ["--version"], { windowsHide: true, timeout: 15_000 }, (err, out) => resolve({ path: exe, version: err ? "" : (String(out).trim().split(/\s+/).at(-1) ?? "") })),
  );
}
