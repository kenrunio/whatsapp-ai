import { readFileSync, existsSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { handle, type McpEnv } from "../src/mcp/server";
import { allowedTools, mcpConfigFor, removeConfig, startToolHost, type ToolHost } from "../src/main/mcp-host";

const SPECS = [{ name: "search_messages", description: "Search", parameters: { type: "object", properties: { words: { type: "array" } } } }];
let host: ToolHost;
let token: string;
const seen: unknown[] = [];

beforeEach(async () => {
  host = await startToolHost();
  token = host.add("assistant", async (call) => {
    seen.push(call);
    return { messages: [{ text: `found ${JSON.stringify(call.args)}` }] };
  });
});
afterEach(() => host.close());

const env = (o: Partial<McpEnv> = {}): McpEnv => ({ pipe: host.pipe, token, feature: "assistant", tools: SPECS, ...o });

describe("WhatsApp Edith's MCP server", () => {
  it("answers initialize and lists its tools", async () => {
    const init: any = await handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }, env());
    expect(init.result.capabilities).toEqual({ tools: {} });
    expect(await handle({ jsonrpc: "2.0", method: "notifications/initialized" }, env())).toBeNull();
    const list: any = await handle({ jsonrpc: "2.0", id: 2, method: "tools/list" }, env());
    expect(list.result.tools).toEqual([{ name: "search_messages", description: "Search", inputSchema: SPECS[0].parameters }]);
  });
  it("a call goes to WhatsApp Edith over the pipe and back", async () => {
    const r: any = await handle({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "search_messages", arguments: { words: ["x"] } } }, env());
    expect(r.result.isError).toBeUndefined();
    expect(JSON.parse(r.result.content[0].text)).toEqual({ messages: [{ text: 'found {"words":["x"]}' }] });
    expect(seen.at(-1)).toMatchObject({ name: "search_messages", args: { words: ["x"] } });
  });
  it("a wrong token, another feature or a tool it wasn't given is refused", async () => {
    const bad: any = await handle({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "search_messages", arguments: {} } }, env({ token: "nope" }));
    expect(bad.result.isError).toBe(true);
    expect(bad.result.content[0].text).toMatch(/not allowed/i);
    const other: any = await handle({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "search_messages", arguments: {} } }, env({ feature: "review" }));
    expect(other.result.isError).toBe(true);
    const missing: any = await handle({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "find_files", arguments: {} } }, env());
    expect(missing.result.content[0].text).toMatch(/no tool called find_files/);
    host.remove(token);
    const gone: any = await handle({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "search_messages", arguments: {} } }, env());
    expect(gone.result.isError).toBe(true);
  });
  it("the CLI's config names only this server and these tools", () => {
    const f = mcpConfigFor({ pipe: host.pipe, token, feature: "assistant", specs: SPECS, script: "C:/app/dist/mcp.js" });
    const c = JSON.parse(readFileSync(f, "utf8"));
    expect(Object.keys(c.mcpServers)).toEqual(["waai"]);
    expect(c.mcpServers.waai.args).toEqual(["C:/app/dist/mcp.js"]);
    expect(c.mcpServers.waai.env).toMatchObject({ ELECTRON_RUN_AS_NODE: "1", WAAI_PIPE: host.pipe, WAAI_TOKEN: token, WAAI_FEATURE: "assistant" });
    expect(JSON.parse(c.mcpServers.waai.env.WAAI_TOOLS)).toEqual(SPECS);
    expect(allowedTools(SPECS)).toEqual(["mcp__waai__search_messages"]);
    removeConfig(f);
    expect(existsSync(f)).toBe(false);
  });
});
