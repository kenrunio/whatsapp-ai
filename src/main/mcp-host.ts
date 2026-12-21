// The other end of WhatsApp Edith's MCP server (src/mcp/server.ts): a named pipe open only on this PC,
// where each tool call from the Claude CLI arrives with its request's token and runs with that
// request's tools. A token is made per request and forgotten when the request ends.

import { randomBytes } from "node:crypto";
import { writeFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:net";
import os from "node:os";
import path from "node:path";

import type { ToolRunner } from "./ai/client";
import type { ToolSpec } from "./ai/tooluse";

export interface ToolHost {
  pipe: string;
  /** a token for one request's tools */
  add(feature: string, run: ToolRunner): string;
  remove(token: string): void;
  close(): void;
}

const MAX_LINE = 1_000_000;

export function startToolHost(): Promise<ToolHost> {
  const id = randomBytes(8).toString("hex");
  const pipe = process.platform === "win32" ? `\\\\.\\pipe\\waai-${id}` : path.join(os.tmpdir(), `waai-${id}.sock`);
  const runs = new Map<string, { feature: string; run: ToolRunner }>();
  const server: Server = createServer((sock) => {
    let buf = "";
    sock.setEncoding("utf8");
    sock.on("data", (d: string) => {
      buf += d;
      if (buf.length > MAX_LINE) return sock.destroy();
      const nl = buf.indexOf("\n");
      if (nl < 0) return;
      const line = buf.slice(0, nl);
      buf = "";
      void (async () => {
        let out: object;
        try {
          const m = JSON.parse(line);
          const r = typeof m.token === "string" ? runs.get(m.token) : undefined;
          if (!r || r.feature !== m.feature) out = { error: "Not allowed." };
          else out = { result: await r.run({ id: randomBytes(4).toString("hex"), name: String(m.name ?? ""), args: m.args && typeof m.args === "object" ? m.args : {} }) };
        } catch (e) {
          out = { error: e instanceof Error ? e.message : String(e) };
        }
        sock.end(`${JSON.stringify(out)}\n`);
      })();
    });
    sock.on("error", () => undefined);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(pipe, () =>
      resolve({
        pipe,
        add(feature, run) {
          const token = randomBytes(24).toString("hex");
          runs.set(token, { feature, run });
          return token;
        },
        remove(token) {
          runs.delete(token);
        },
        close() {
          server.close();
        },
      }),
    );
  });
}

/** The CLI's --mcp-config for one request: WhatsApp Edith's MCP server with just these tools. A temp file. */
export function mcpConfigFor(o: { pipe: string; token: string; feature: string; specs: ToolSpec[]; script: string; dir?: string }): string {
  const file = path.join(o.dir ?? os.tmpdir(), `waai-mcp-${randomBytes(6).toString("hex")}.json`);
  const config = {
    mcpServers: {
      waai: {
        type: "stdio",
        command: process.execPath,
        args: [o.script],
        env: { ELECTRON_RUN_AS_NODE: "1", WAAI_PIPE: o.pipe, WAAI_TOKEN: o.token, WAAI_FEATURE: o.feature, WAAI_TOOLS: JSON.stringify(o.specs) },
      },
    },
  };
  writeFileSync(file, JSON.stringify(config), { mode: 0o600 });
  return file;
}

export const allowedTools = (specs: ToolSpec[]) => specs.map((s) => `mcp__waai__${s.name}`);

export const removeConfig = (file: string) => rmSync(file, { force: true });
