import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const dir = mkdtempSync(path.join(os.tmpdir(), "waai-key-"));
let canDecrypt = true;
vi.mock("electron", () => ({
  app: { getPath: () => dir },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s),
    decryptString: (b: Buffer) => {
      if (!canDecrypt) throw new Error("can't");
      return b.toString();
    },
  },
}));
import { archiveKey } from "../src/main/settings";

beforeEach(() => {
  canDecrypt = true;
  rmSync(path.join(dir, "secrets.json"), { force: true });
});
afterEach(() => rmSync(path.join(dir, "secrets.json"), { force: true }));

describe("the archive's key", () => {
  it("made once, then the same", () => {
    const k = archiveKey(false);
    expect(k.length).toBe(32);
    expect(archiveKey(true).equals(k)).toBe(true);
  });
  it("can't be read while an archive exists: refused, never replaced", () => {
    const k = archiveKey(false);
    canDecrypt = false;
    expect(() => archiveKey(true)).toThrow(/key/i);
    canDecrypt = true;
    expect(archiveKey(true).equals(k)).toBe(true);
  });
  it("gone while an archive exists: refused", () => {
    writeFileSync(path.join(dir, "secrets.json"), "{}");
    expect(() => archiveKey(true)).toThrow(/key/i);
  });
});
