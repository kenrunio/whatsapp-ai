// WhatsApp Edith's tools for the Claude CLI: a tiny MCP server (stdio, newline-delimited JSON-RPC) that the
// CLI starts for one request. It lists the tools it was given (WAAI_TOOLS) and passes each call to the
// running WhatsApp Edith over a local named pipe, with that request's token. It has no tools of its own.
// Built to dist/mcp.js and run with Electron's Node (ELECTRON_RUN_AS_NODE=1).

import { connect } from "node:net";
import { createInterface } from "node:readline";

export interface McpEnv {
  pipe: string;
  token: string;
  feature: string;
  tools: { name: string; description: string; parameters: Record<string, unknown> }[];
}

type Rpc = { jsonrpc?: string; id?: number | string | null; method?: string; params?: any };

/** One tool call to WhatsApp Edith over its pipe. */
export function callHost(pipe: string, token: string, feature: string, name: string, args: unknown, timeoutMs = 120_000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const sock = connect(pipe);
    let buf = "";
    const timer = setTimeout(() => {
      sock.destroy();
      reject(new Error("WhatsApp Edith didn't answer."));
    }, timeoutMs);
    sock.on("connect", () => sock.write(`${JSON.stringify({ token, feature, name, args })}\n`));
    sock.on("data", (d) => {
      buf += d;
      const nl = buf.indexOf("\n");
      if (nl < 0) return;
      clearTimeout(timer);
      sock.end();
      try {
        const r = JSON.parse(buf.slice(0, nl));
        if (r.error) reject(new Error(String(r.error)));
        else resolve(r.result);
      } catch {
        reject(new Error("WhatsApp Edith sent an unreadable answer."));
      }
    });
    sock.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}

/** The answer to one JSON-RPC message (null for a notification). */
export async function handle(msg: Rpc, env: McpEnv, call = callHost): Promise<object | null> {
  const reply = (result: object) => ({ jsonrpc: "2.0", id: msg.id ?? null, result });
  const error = (code: number, message: string) => ({ jsonrpc: "2.0", id: msg.id ?? null, error: { code, message } });
  if (msg.id === undefined || msg.id === null) return null;
  switch (msg.method) {
    case "initialize":
      return reply({ protocolVersion: msg.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "waai", version: "1.0.0" } });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: env.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.parameters })) });
    case "tools/call": {
      const name = String(msg.params?.name ?? "");
      if (!env.tools.some((t) => t.name === name)) return reply({ content: [{ type: "text", text: `There is no tool called ${name}.` }], isError: true });
      try {
        const result = await call(env.pipe, env.token, env.feature, name, msg.params?.arguments ?? {});
        return reply({ content: [{ type: "text", text: JSON.stringify(result) }] });
      } catch (e) {
        return reply({ content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }], isError: true });
      }
    }
    default:
      return error(-32601, `Unknown method ${msg.method}`);
  }
}

function main() {
  let tools: McpEnv["tools"] = [];
  try {
    tools = JSON.parse(process.env.WAAI_TOOLS ?? "[]");
  } catch {
    // none
  }
  const env: McpEnv = { pipe: process.env.WAAI_PIPE ?? "", token: process.env.WAAI_TOKEN ?? "", feature: process.env.WAAI_FEATURE ?? "", tools };
  const rl = createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    let msg: Rpc;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    void handle(msg, env).then((r) => {
      if (r) process.stdout.write(`${JSON.stringify(r)}\n`);
    });
  });
  rl.on("close", () => process.exit(0));
}

if (process.env.WAAI_PIPE && require.main === module) main();
