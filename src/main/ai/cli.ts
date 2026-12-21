// The Claude CLI on this computer as the AI (Personal Settings › AI › Claude CLI): one `claude -p` run
// per request, as KidSafe's server/checker.js does. Its own tools (files, shell, web) are off, and
// none of the user's settings, hooks or other MCP servers are loaded; a request that needs tools gets
// only WhatsApp AI's own, through an MCP config made for that request (src/main/mcp-host.ts). The
// prompt goes in on stdin, the answer comes back as the CLI's JSON result.

import { spawn } from "node:child_process";

import { AiError, CompleteOpts, JSON_ONLY } from "./provider";

export interface CliOpts {
  system: string;
  /** "" = the CLI's own default */
  model: string;
  /** JSON schema for a structured answer */
  schema?: object;
  /** an MCP config file with WhatsApp AI's tools for this request */
  mcpConfig?: string;
  /** the tools it may call (mcp__waai__<name>) */
  allowed?: string[];
}

export function cliArgs(o: CliOpts): string[] {
  const a = ["-p", "--output-format", "json", "--no-session-persistence", "--setting-sources", "", "--strict-mcp-config", "--tools", "", "--system-prompt", o.system];
  if (o.model.trim()) a.push("--model", o.model.trim());
  if (o.schema) a.push("--json-schema", JSON.stringify(o.schema));
  if (o.mcpConfig) a.push("--mcp-config", o.mcpConfig);
  if (o.allowed?.length) a.push("--allowedTools", o.allowed.join(","));
  return a;
}

/** The answer text from the CLI's JSON output. */
export function parseCliOutput(stdout: string): string {
  let j: any;
  try {
    j = JSON.parse(stdout.trim().split(/\r?\n/).filter(Boolean).at(-1) ?? "");
  } catch {
    throw new AiError("ai_bad_reply", "The Claude CLI sent an unreadable answer.");
  }
  if (j?.is_error) throw new AiError("ai_error", `Claude CLI: ${String(j.result || j.subtype || "error").slice(0, 300)}`);
  if (j?.structured_output !== undefined && j.structured_output !== null) return JSON.stringify(j.structured_output);
  const text = typeof j?.result === "string" ? j.result : "";
  if (!text) throw new AiError("ai_empty", "The Claude CLI returned an empty answer.");
  return text;
}

/** Run the CLI once. `exe` is the claude command (PROVIDERS.cli.base, or a full path). */
export function runCli(exe: string, o: CliOpts, prompt: string, opts: CompleteOpts = {}): Promise<string> {
  const system = opts.json && !o.schema ? `${o.system}\n\n${JSON_ONLY}` : o.system;
  const args = cliArgs({ ...o, system });
  const timeout = opts.timeoutMs ?? 120_000;
  return new Promise((resolve, reject) => {
    let p;
    try {
      p = spawn(exe, args, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    } catch (e) {
      return reject(new AiError("ai_cli", `Couldn't start the Claude CLI (${exe}). Is Claude Code installed?`));
    }
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      p.kill();
      reject(new AiError("ai_timeout", "The Claude CLI took too long to answer. Try again."));
    }, timeout);
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", () => {
      clearTimeout(timer);
      reject(new AiError("ai_cli", `Couldn't start the Claude CLI (${exe}). Is Claude Code installed?`));
    });
    p.on("close", (code) => {
      clearTimeout(timer);
      try {
        resolve(parseCliOutput(out));
      } catch (e) {
        if (code && !out.trim()) reject(new AiError("ai_cli", `The Claude CLI stopped (code ${code})${err ? `: ${err.trim().slice(0, 200)}` : ""}.`));
        else reject(e);
      }
    });
    p.stdin.end(prompt);
  });
}
