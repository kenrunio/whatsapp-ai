// Calling the model: one HTTP round trip (with one retry when the provider is overloaded), plain
// or JSON answers, and the tool-use loop.

import { AiError, BuiltRequest, CompleteOpts, Provider, buildRequest, classifyError, parseJsonReply, parseResponse } from "./provider";
import { findClaude, runCli } from "./cli";
import { findCodex, runCodex } from "./codex";
import { toolLoopText } from "./textloop";

/** "claude" (the CLI provider's base) → where Claude Code is installed, if found. */
const cliExe = (base: string) => (base === "claude" ? (findClaude() ?? base) : base);
/** "codex" (the Codex provider's base) → where Codex is on this PC. */
const codexExe = (base: string) => {
  if (base !== "codex") return base;
  const exe = findCodex();
  if (!exe) throw new AiError("ai_cli", "The Codex CLI isn't on this PC: install the ChatGPT desktop app (Codex) and sign in.");
  return exe;
};
import { ToolCall, ToolSpec, buildToolRequest, parseTurn, resultsMessage, userMessage } from "./tooluse";

export interface AiConfig {
  provider: Provider;
  model: string;
  /** the API's address; for the Claude CLI, the claude command */
  base: string;
  key: string;
  /** the built-in fake model (tests / demo) */
  demo: boolean;
  /** Claude CLI only: makes the MCP config that gives a request WhatsApp Edith's tools (src/main/mcp-host.ts) */
  cliTools?: (tools: ToolSpec[], run: ToolRunner) => Promise<{ config: string; allowed: string[]; done: () => void }>;
}

type Json = any;

async function send(cfg: AiConfig, req: BuiltRequest, timeoutMs: number): Promise<Json> {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(req.url, {
        method: "POST",
        headers: { "content-type": "application/json", [req.keyHeader]: req.keyHeader === "authorization" ? `Bearer ${cfg.key}` : cfg.key, ...req.headers },
        body: JSON.stringify(req.body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      const timedOut = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
      throw new AiError(
        timedOut ? "ai_timeout" : "ai_network",
        timedOut ? "The AI took too long to answer. Try again." : "Couldn't reach the AI service. Check the internet connection.",
      );
    }
    const text = await res.text();
    let body: Json = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
    if (res.ok) {
      if (body === null) throw new AiError("ai_bad_reply", "The AI service sent an unreadable answer.");
      return body;
    }
    const err = classifyError(cfg.provider, res.status, body);
    if (err.retryable && attempt === 0) {
      await new Promise((r) => setTimeout(r, 1500));
      continue;
    }
    throw err;
  }
}

export async function complete(cfg: AiConfig, system: string, prompt: string, opts: CompleteOpts = {}): Promise<string> {
  if (cfg.provider === "cli" && !cfg.demo) return runCli(cliExe(cfg.base), { system, model: cfg.model }, prompt, opts);
  if (cfg.provider === "codex" && !cfg.demo) return runCodex(codexExe(cfg.base), { system, model: cfg.model }, prompt, opts);
  const req = buildRequest(cfg.provider, cfg.base, cfg.model, system, prompt, opts);
  return parseResponse(cfg.provider, await send(cfg, req, opts.timeoutMs ?? 60_000));
}

export async function completeJson<T = Json>(cfg: AiConfig, system: string, prompt: string, opts: CompleteOpts = {}): Promise<T> {
  return parseJsonReply(await complete(cfg, system, prompt, { ...opts, json: true })) as T;
}

/** Runs a tool the model asked for; problems come back as {error} for the model to deal with. */
export type ToolRunner = (call: ToolCall) => Promise<unknown>;

const MAX_ROUNDS = 8;

/** A JSON answer from a model that may call `tools` first (each round's calls run in parallel). */
export async function completeJsonTools<T = Json>(cfg: AiConfig, system: string, prompt: string, tools: ToolSpec[], run: ToolRunner, opts: CompleteOpts = {}): Promise<T> {
  if (cfg.provider === "cli" && !cfg.demo) {
    const t = tools.length && cfg.cliTools ? await cfg.cliTools(tools, run) : null;
    try {
      return parseJsonReply(await runCli(cliExe(cfg.base), { system, model: cfg.model, mcpConfig: t?.config, allowed: t?.allowed }, prompt, { ...opts, json: true, timeoutMs: opts.timeoutMs ?? 180_000 })) as T;
    } finally {
      t?.done();
    }
  }
  // Codex gets no tools of its own: it asks for WhatsApp Edith's in its reply and they run here
  if (cfg.provider === "codex" && !cfg.demo) {
    const exe = codexExe(cfg.base);
    return toolLoopText<T>((sys, p) => runCodex(exe, { system: sys, model: cfg.model }, p, { ...opts, json: true, timeoutMs: opts.timeoutMs ?? 180_000 }), system, prompt, tools, run);
  }
  const history: Json[] = [userMessage(cfg.provider, prompt)];
  const o = { ...opts, json: true };
  for (let round = 0; round < MAX_ROUNDS; round++) {
    // the last round offers no tools, so the model has to answer
    const offer = round < MAX_ROUNDS - 1 ? tools : [];
    const req = buildToolRequest(cfg.provider, cfg.base, cfg.model, system, history, offer, o);
    const turn = parseTurn(cfg.provider, await send(cfg, req, o.timeoutMs ?? 90_000));
    if (turn.kind === "text") return parseJsonReply(turn.text) as T;
    history.push(turn.assistant);
    const results = await Promise.all(
      turn.calls.map(async (c): Promise<[ToolCall, unknown]> => {
        try {
          return [c, await run(c)];
        } catch (e) {
          return [c, { error: e instanceof Error ? e.message : String(e) }];
        }
      }),
    );
    const answer = resultsMessage(cfg.provider, results);
    if (Array.isArray(answer)) history.push(...answer);
    else history.push(answer);
  }
  throw new AiError("ai_bad_reply", "The AI kept looking things up without answering. Try a simpler instruction.");
}
