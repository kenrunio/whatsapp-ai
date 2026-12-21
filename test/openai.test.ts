import { describe, expect, it } from "vitest";

import { AiError, PROVIDERS, buildRequest, classifyError, parseResponse } from "../src/main/ai/provider";
import { buildToolRequest, parseTurn, resultsMessage, userMessage } from "../src/main/ai/tooluse";
import { cliArgs, parseCliOutput } from "../src/main/ai/cli";

describe("OpenAI and xAI", () => {
  it("chat completions with a bearer key and JSON mode", () => {
    const r = buildRequest("openai", "https://api.openai.com/", "gpt-5-mini", "be brief", "hi", { json: true, maxTokens: 100 });
    expect(r.url).toBe("https://api.openai.com/v1/chat/completions");
    expect(r.keyHeader).toBe("authorization");
    const b = r.body as any;
    expect(b.model).toBe("gpt-5-mini");
    expect(b.messages).toEqual([
      { role: "system", content: expect.stringMatching(/^be brief[\s\S]*JSON only/) },
      { role: "user", content: "hi" },
    ]);
    expect(b.response_format).toEqual({ type: "json_object" });
    expect(b.max_completion_tokens).toBe(100);
  });
  it("xAI speaks the same format at its own address", () => {
    expect(PROVIDERS.xai.base).toBe("https://api.x.ai");
    expect(buildRequest("xai", PROVIDERS.xai.base, "grok-4-fast", "", "hi", {}).url).toBe("https://api.x.ai/v1/chat/completions");
  });
  it("reads the answer, and a cut-off one is an error", () => {
    expect(parseResponse("openai", { choices: [{ message: { content: "hi" }, finish_reason: "stop" }] })).toBe("hi");
    expect(() => parseResponse("openai", { choices: [{ message: { content: "h" }, finish_reason: "length" }] })).toThrow(/cut off/);
    expect(() => parseResponse("openai", { choices: [{ message: { refusal: "no" }, finish_reason: "stop" }] })).toThrow(AiError);
  });
  it("a bad key in words he can act on", () => {
    expect(classifyError("openai", 401, { error: { message: "Incorrect API key" } }).code).toBe("ai_bad_key");
    expect(classifyError("xai", 429, {}).code).toBe("ai_quota");
  });
  it("tool calls and their results", () => {
    const t = parseTurn("openai", { choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "x", arguments: '{"a":1}' } }] } }] });
    expect(t.kind).toBe("calls");
    if (t.kind !== "calls") return;
    expect(t.calls).toEqual([{ id: "c1", name: "x", args: { a: 1 } }]);
    expect(resultsMessage("openai", [[t.calls[0], { ok: 1 }]])).toEqual([{ role: "tool", tool_call_id: "c1", content: '{"ok":1}' }]);
    expect(userMessage("openai", "q")).toEqual({ role: "user", content: "q" });
    const req = buildToolRequest("openai", "https://api.openai.com", "m", "sys", [userMessage("openai", "q")], [{ name: "x", description: "d", parameters: { type: "object" } }], { json: true });
    const b = req.body as any;
    expect(b.tools).toEqual([{ type: "function", function: { name: "x", description: "d", parameters: { type: "object" } } }]);
    expect(b.messages[0].role).toBe("system");
    expect(b.response_format).toBeUndefined();
  });
});

describe("Claude CLI", () => {
  it("runs with its own tools off and nothing of his loaded", () => {
    const a = cliArgs({ system: "sys", model: "" });
    expect(a).toContain("-p");
    expect(a.join(" ")).toContain("--output-format json");
    expect(a[a.indexOf("--tools") + 1]).toBe("");
    expect(a[a.indexOf("--setting-sources") + 1]).toBe("");
    expect(a).toContain("--strict-mcp-config");
    expect(a).toContain("--no-session-persistence");
    expect(a).not.toContain("--model");
    expect(a).not.toContain("--mcp-config");
  });
  it("a schema, a model and tools when given", () => {
    const a = cliArgs({ system: "s", model: "sonnet", schema: { type: "object" }, mcpConfig: "C:/t/m.json", allowed: ["mcp__waai__search_messages"] });
    expect(a[a.indexOf("--model") + 1]).toBe("sonnet");
    expect(a[a.indexOf("--json-schema") + 1]).toBe('{"type":"object"}');
    expect(a[a.indexOf("--mcp-config") + 1]).toBe("C:/t/m.json");
    expect(a[a.indexOf("--allowedTools") + 1]).toBe("mcp__waai__search_messages");
  });
  it("reads its answer", () => {
    expect(parseCliOutput('{"type":"result","is_error":false,"result":"OK"}')).toBe("OK");
    expect(parseCliOutput('{"type":"result","is_error":false,"result":"","structured_output":{"a":1}}')).toBe('{"a":1}');
    expect(() => parseCliOutput('{"type":"result","is_error":true,"result":"Not logged in"}')).toThrow(/Not logged in/);
    expect(() => parseCliOutput("garbage")).toThrow(AiError);
  });
});
