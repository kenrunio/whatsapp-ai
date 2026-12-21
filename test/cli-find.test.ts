import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { findClaude } from "../src/main/ai/cli";

const dir = mkdtempSync(path.join(os.tmpdir(), "waai-cli-"));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const touch = (p: string) => {
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, "");
  return p;
};

describe("finding the Claude CLI", () => {
  it("where its installer puts it, even before Windows' PATH is updated for this app", () => {
    const exe = touch(path.join(dir, "home", ".local", "bin", "claude.exe"));
    expect(findClaude({ USERPROFILE: path.join(dir, "home"), PATH: "" })).toBe(exe);
  });
  it("else on the PATH", () => {
    const exe = touch(path.join(dir, "tools", "claude.exe"));
    expect(findClaude({ USERPROFILE: path.join(dir, "nobody"), PATH: [path.join(dir, "empty"), path.join(dir, "tools")].join(path.delimiter) })).toBe(exe);
  });
  it("not installed: null", () => {
    expect(findClaude({ USERPROFILE: path.join(dir, "nobody"), PATH: path.join(dir, "empty") })).toBeNull();
  });
});
