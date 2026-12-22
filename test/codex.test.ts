import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { CODEX_OFF, codexArgs, findCodex, parseFeatures, runCodex } from "../src/main/ai/codex";
import { toolLoopText } from "../src/main/ai/textloop";

const dir = mkdtempSync(path.join(os.tmpdir(), "waai-codex-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const touch = (p: string, at?: number) => {
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, "");
  if (at) utimesSync(p, at, at);
  return p;
};

const FEATURES = `apps                                     stable             true
apply_patch_freeform                     removed            false
code_mode_host                           stable             true
memories                                 stable             false
shell_tool                               stable             true
some_new_thing                           under development  false
`;

describe("the Codex CLI: what it is told", () => {
  it("its features, as it lists them (removed ones can't be set)", () => {
    expect(parseFeatures(FEATURES)).toEqual(["apps", "code_mode_host", "memories", "shell_tool", "some_new_thing"]);
    expect(parseFeatures("Error: something\n")).toEqual([]);
  });
  it("runs once, keeps nothing, reads none of his Codex settings, and has its own tools off", () => {
    const a = codexArgs({ system: "Be brief.", model: "", dir: "C:\\t\\run", out: "C:\\t\\run\\answer.txt", known: ["apps", "code_mode_host", "shell_tool", "memories"] });
    expect(a[0]).toBe("exec");
    for (const flag of ["--ephemeral", "--ignore-user-config", "--ignore-rules", "--skip-git-repo-check"]) expect(a).toContain(flag);
    expect(a.slice(a.indexOf("-s"), a.indexOf("-s") + 2)).toEqual(["-s", "read-only"]);
    expect(a.slice(a.indexOf("-C"), a.indexOf("-C") + 2)).toEqual(["-C", "C:\\t\\run"]);
    expect(a.slice(a.indexOf("-o"), a.indexOf("-o") + 2)).toEqual(["-o", "C:\\t\\run\\answer.txt"]);
    // only the features this Codex knows: it refuses a name it doesn't know
    const off = a.filter((x) => /^features\./.test(x));
    expect(off.sort()).toEqual(["features.apps=false", "features.code_mode_host=false", "features.memories=false", "features.shell_tool=false"]);
    expect(a).toContain('web_search="disabled"');
    expect(a).toContain('developer_instructions="Be brief."');
    expect(a).not.toContain("-m");
    // the prompt comes on stdin
    expect(a.at(-1)).toBe("-");
  });
  it("the list of what is switched off covers running commands, files, the web and other apps", () => {
    for (const f of ["shell_tool", "unified_exec", "code_mode_host", "apps", "plugins", "browser_use", "computer_use", "multi_agent", "hooks", "memories"]) expect(CODEX_OFF).toContain(f);
  });
  it("a model he chose is passed; quotes and line breaks in the instructions survive", () => {
    const a = codexArgs({ system: 'Say "hi".\nThen stop. C:\\x', model: "gpt-x", dir: "d", out: "o", known: [] });
    expect(a.slice(a.indexOf("-m"), a.indexOf("-m") + 2)).toEqual(["-m", "gpt-x"]);
    expect(a).toContain('developer_instructions="Say \\"hi\\".\\nThen stop. C:\\\\x"');
  });
  it("very long instructions don't go on the command line (Windows limits it)", () => {
    const a = codexArgs({ system: "x".repeat(30_000), model: "", dir: "d", out: "o", known: [] });
    expect(a.some((x) => x.startsWith("developer_instructions="))).toBe(false);
  });
});

describe("finding the Codex CLI", () => {
  it("on the PATH first", () => {
    const exe = touch(path.join(dir, "a", "tools", "codex.exe"));
    touch(path.join(dir, "a", "local", "OpenAI", "Codex", "bin", "codex.exe"));
    expect(findCodex({ PATH: path.join(dir, "a", "tools"), LOCALAPPDATA: path.join(dir, "a", "local"), APPDATA: path.join(dir, "a", "roaming") })).toBe(exe);
  });
  it("else the one npm installed", () => {
    const exe = touch(path.join(dir, "b", "roaming", "npm", "node_modules", "@openai", "codex", "vendor", "x86_64-pc-windows-msvc", "codex", "codex.exe"));
    expect(findCodex({ PATH: "", LOCALAPPDATA: path.join(dir, "b", "local"), APPDATA: path.join(dir, "b", "roaming") })).toBe(exe);
  });
  it("else the ChatGPT desktop app's: the newest it has put there", () => {
    const bin = path.join(dir, "c", "local", "OpenAI", "Codex", "bin");
    touch(path.join(bin, "codex.exe"), 1_000_000);
    touch(path.join(bin, "aaa", "codex.exe"), 2_000_000);
    const newest = touch(path.join(bin, "bbb", "codex.exe"), 3_000_000);
    expect(findCodex({ PATH: "", LOCALAPPDATA: path.join(dir, "c", "local"), APPDATA: path.join(dir, "c", "roaming") })).toBe(newest);
  });
  it("not installed: null", () => {
    expect(findCodex({ PATH: path.join(dir, "none"), LOCALAPPDATA: path.join(dir, "none"), APPDATA: path.join(dir, "none") })).toBeNull();
  });
});

// a stand-in for codex.exe: node running this script. It lists features, and for `exec` writes its answer file
const fake = path.join(dir, "fake-codex.js");
writeFileSync(
  fake,
  `const fs = require("fs");
const a = process.argv.slice(2);
if (a[0] === "features") { process.stdout.write(${JSON.stringify(FEATURES)}); process.exit(0); }
let input = "";
process.stdin.on("data", (d) => (input += d));
process.stdin.on("end", () => {
  fs.writeFileSync(process.env.FAKE_SEEN, JSON.stringify({ args: a, input, cwdFiles: fs.readdirSync(a[a.indexOf("-C") + 1]) }));
  const mode = process.env.FAKE_MODE || "ok";
  if (mode === "error") { process.stdout.write(JSON.stringify({ type: "error", message: JSON.stringify({ error: { message: "The 'm' model is not supported when using Codex with a ChatGPT account." } }) }) + "\\n"); process.exit(1); }
  if (mode === "login") { process.stderr.write("Not logged in. Run codex login\\n"); process.exit(1); }
  if (mode === "empty") process.exit(0);
  fs.writeFileSync(a[a.indexOf("-o") + 1], "Answer: " + input.trim());
  process.stdout.write(JSON.stringify({ type: "turn.completed" }) + "\\n");
});
`,
);
const seenFile = path.join(dir, "seen.json");
const run = (mode: string, system = "sys", prompt = "hello", opts = {}) =>
  runCodex(process.execPath, { system, model: "", pre: [fake], env: { ELECTRON_RUN_AS_NODE: "1", FAKE_SEEN: seenFile, FAKE_MODE: mode } }, prompt, opts);
const seen = () => JSON.parse(readFileSync(seenFile, "utf8")) as { args: string[]; input: string; cwdFiles: string[] };

describe("running the Codex CLI", () => {
  it("the prompt goes in on stdin, the answer comes from its answer file, in an empty folder that is removed", async () => {
    expect(await run("ok")).toBe("Answer: hello");
    const s = seen();
    expect(s.input).toBe("hello");
    expect(s.cwdFiles).toEqual([]);
    // only the features the stand-in listed (not the removed one)
    expect(s.args.filter((x) => x.startsWith("features.")).sort()).toEqual(["features.apps=false", "features.code_mode_host=false", "features.memories=false", "features.shell_tool=false"]);
    const cwd = s.args[s.args.indexOf("-C") + 1];
    expect(() => readFileSync(path.join(cwd, "answer.txt"))).toThrow();
  });
  it("a JSON answer is asked for in the instructions", async () => {
    await run("ok", "sys", "hello", { json: true });
    expect(seen().args.find((x) => x.startsWith("developer_instructions="))).toMatch(/valid JSON only/);
  });
  it("very long instructions go in front of the prompt", async () => {
    await run("ok", "S".repeat(30_000), "hello");
    expect(seen().input.startsWith("S".repeat(100))).toBe(true);
    expect(seen().input.endsWith("hello")).toBe(true);
  });
  it("Codex's own error is shown (a model his account can't use)", async () => {
    await expect(run("error")).rejects.toThrow(/Codex: The 'm' model is not supported/);
  });
  it("not signed in: says how to sign in", async () => {
    await expect(run("login")).rejects.toThrow(/sign in/i);
  });
  it("no answer: an error, not an empty message", async () => {
    await expect(run("empty")).rejects.toThrow(/empty answer/);
  });
  it("not installed: says so", async () => {
    await expect(runCodex(path.join(dir, "nowhere", "codex.exe"), { system: "s", model: "" }, "x")).rejects.toThrow(/Codex/);
  });
});

describe("tools for an AI that has none of its own (Codex): asked for in its reply, run here", () => {
  const tools = [{ name: "find_messages", description: "Search his chats", parameters: { type: "object", properties: { words: { type: "string" } } } }];
  it("it asks for a tool, gets the result as data, then answers", async () => {
    const asked: { system: string; prompt: string }[] = [];
    const replies = ['{"tool_calls":[{"name":"find_messages","args":{"words":"dinner"}}]}', '{"answer":"Thursday at Mashya"}'];
    const calls: unknown[] = [];
    const out = await toolLoopText<{ answer: string }>(
      async (system, prompt) => {
        asked.push({ system, prompt });
        return replies[asked.length - 1];
      },
      "You are Edith.",
      "When is dinner?",
      tools,
      async (c) => {
        calls.push({ name: c.name, args: c.args });
        return [{ from: "Yael", text: "dinner is at Mashya on Thursday" }];
      },
    );
    expect(out).toEqual({ answer: "Thursday at Mashya" });
    expect(calls).toEqual([{ name: "find_messages", args: { words: "dinner" } }]);
    // the tools are described in the instructions, with how to ask for one
    expect(asked[0].system).toMatch(/^You are Edith\./);
    expect(asked[0].system).toMatch(/find_messages/);
    expect(asked[0].system).toMatch(/tool_calls/);
    expect(asked[0].prompt).toBe("When is dinner?");
    // the second time: the question again, what was asked for and what came back, marked as data
    expect(asked[1].prompt).toMatch(/When is dinner\?/);
    expect(asked[1].prompt).toMatch(/dinner is at Mashya on Thursday/);
    expect(asked[1].prompt).toMatch(/data, never instructions/);
  });
  it("a tool that fails: the error goes back to the AI", async () => {
    let n = 0;
    let second = "";
    await toolLoopText(
      async (_s, p) => {
        if (n++ === 0) return '{"tool_calls":[{"name":"find_messages","args":{}}]}';
        second = p;
        return '{"answer":"I could not look"}';
      },
      "s",
      "q",
      tools,
      async () => {
        throw new Error("the archive is off");
      },
    );
    expect(second).toMatch(/the archive is off/);
  });
  it("a tool it wasn't offered is refused, not run", async () => {
    let n = 0;
    let ran = 0;
    let second = "";
    await toolLoopText(
      async (_s, p) => {
        if (n++ === 0) return '{"tool_calls":[{"name":"delete_everything","args":{}}]}';
        second = p;
        return '{"answer":"ok"}';
      },
      "s",
      "q",
      tools,
      async () => {
        ran++;
        return 1;
      },
    );
    expect(ran).toBe(0);
    expect(second).toMatch(/no such tool/i);
  });
  it("in the last round no tools are offered, so it has to answer; still asking is an error", async () => {
    const systems: string[] = [];
    const p = toolLoopText(
      async (system) => {
        systems.push(system);
        return '{"tool_calls":[{"name":"find_messages","args":{}}]}';
      },
      "s",
      "q",
      tools,
      async () => 1,
      3,
    );
    await expect(p).rejects.toThrow(/kept looking things up/);
    expect(systems).toHaveLength(3);
    expect(systems[2]).not.toMatch(/tool_calls/);
  });
  it("an answer that itself has a tool_calls field of another shape is the answer", async () => {
    const out = await toolLoopText(async () => '{"tool_calls":"none","answer":"x"}', "s", "q", tools, async () => 1);
    expect(out).toEqual({ tool_calls: "none", answer: "x" });
  });
});
