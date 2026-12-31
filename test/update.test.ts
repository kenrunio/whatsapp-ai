import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Updater, WEEK, newer, readRelease, type UpdateSettings } from "../src/main/update";

const INSTALLER = Buffer.from("the installer's bytes");
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/** GitHub's answer for the latest release, as far as it is read */
const github = (version = "1.6.0", over: Record<string, unknown> = {}, asset: Record<string, unknown> = {}) => ({
  tag_name: `v${version}`,
  draft: false,
  prerelease: false,
  body: "**New**\n- says done",
  assets: [
    {
      name: `WhatsApp-Edith-Setup-${version}.exe`,
      size: INSTALLER.length,
      digest: `sha256:${sha(INSTALLER)}`,
      state: "uploaded",
      browser_download_url: `https://github.com/kenrunio/whatsapp-ai/releases/download/v${version}/WhatsApp-Edith-Setup-${version}.exe`,
      ...asset,
    },
  ],
  ...over,
});

describe("versions", () => {
  it("compares number by number", () => {
    expect(newer("1.5.18", "1.5.17")).toBe(true);
    expect(newer("1.10.0", "1.9.9")).toBe(true);
    expect(newer("2.0.0", "1.99.99")).toBe(true);
    expect(newer("1.5.17", "1.5.17")).toBe(false);
    expect(newer("1.5.9", "1.5.17")).toBe(false);
  });
});

describe("reading a release from GitHub", () => {
  it("takes the version, the notes and the installer with its size and SHA-256", () => {
    expect(readRelease(github())).toEqual({
      version: "1.6.0",
      notes: "**New**\n- says done",
      name: "WhatsApp-Edith-Setup-1.6.0.exe",
      size: INSTALLER.length,
      sha256: sha(INSTALLER),
      url: "https://github.com/kenrunio/whatsapp-ai/releases/download/v1.6.0/WhatsApp-Edith-Setup-1.6.0.exe",
    });
  });
  it("not a draft or a pre-release, and only a tag that is a version", () => {
    expect(readRelease(github("1.6.0", { draft: true }))).toBeNull();
    expect(readRelease(github("1.6.0", { prerelease: true }))).toBeNull();
    expect(readRelease(github("1.6.0", { tag_name: "nightly" }))).toBeNull();
    expect(readRelease(github("1.6.0", { tag_name: "v1.6.0-beta" }))).toBeNull();
    expect(readRelease(null)).toBeNull();
    expect(readRelease({ message: "Not Found" })).toBeNull();
  });
  it("only the installer of that version, from that release of this repository, with a SHA-256", () => {
    expect(readRelease(github("1.6.0", {}, { name: "Something-Else.exe" }))).toBeNull();
    expect(readRelease(github("1.6.0", {}, { name: "WhatsApp-Edith-Setup-1.5.0.exe" }))).toBeNull();
    expect(readRelease(github("1.6.0", {}, { browser_download_url: "https://example.com/WhatsApp-Edith-Setup-1.6.0.exe" }))).toBeNull();
    expect(readRelease(github("1.6.0", {}, { browser_download_url: "https://github.com/someone/else/releases/download/v1.6.0/WhatsApp-Edith-Setup-1.6.0.exe" }))).toBeNull();
    expect(readRelease(github("1.6.0", {}, { browser_download_url: "http://github.com/kenrunio/whatsapp-ai/releases/download/v1.6.0/WhatsApp-Edith-Setup-1.6.0.exe" }))).toBeNull();
    expect(readRelease(github("1.6.0", {}, { digest: undefined }))).toBeNull();
    expect(readRelease(github("1.6.0", {}, { digest: "md5:abc" }))).toBeNull();
    expect(readRelease(github("1.6.0", {}, { size: 0 }))).toBeNull();
    expect(readRelease(github("1.6.0", {}, { state: "starter" }))).toBeNull();
  });
});

describe("the update check", () => {
  let dir: string;
  let st: UpdateSettings;
  let now: number;
  let latest: () => Promise<unknown>;
  let served: Buffer;
  let ran: string[];
  let offered: number;
  let before: number;
  let u: Updater;
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "waai-update-"));
    st = { auto: true, checkedAt: 0, skipped: "" };
    now = 10 * WEEK;
    latest = async () => github();
    served = INSTALLER;
    ran = [];
    offered = 0;
    before = 0;
    u = new Updater({
      version: "1.5.17",
      dir,
      now: () => now,
      settings: () => st,
      save: (p) => (st = { ...st, ...p }),
      latest: () => latest(),
      fetchFile: async (url, file, onBytes) => {
        expect(url).toBe("https://github.com/kenrunio/whatsapp-ai/releases/download/v1.6.0/WhatsApp-Edith-Setup-1.6.0.exe");
        writeFileSync(file, served);
        onBytes(served.length);
      },
      offer: () => void offered++,
      beforeInstall: () => void before++,
      run: (file) => void ran.push(file),
    });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("is due once a week, not while it is turned off", () => {
    expect(u.due()).toBe(true);
    st.checkedAt = now - WEEK + 1000;
    expect(u.due()).toBe(false);
    st.checkedAt = now - WEEK;
    expect(u.due()).toBe(true);
    st.auto = false;
    expect(u.due()).toBe(false);
  });
  it("a newer release is offered, with its notes; the check is remembered", async () => {
    await u.check(false);
    expect(u.view()).toMatchObject({ phase: "available", version: "1.6.0", notes: "**New**\n- says done", error: "" });
    expect(offered).toBe(1);
    expect(st.checkedAt).toBe(now);
    expect(u.due()).toBe(false);
  });
  it("the same version or an older one: nothing offered, and it says this is the latest", async () => {
    latest = async () => github("1.5.17");
    await u.check(false);
    expect(u.view()).toMatchObject({ phase: "idle", latest: true });
    latest = async () => github("1.5.0");
    await u.check(true);
    expect(u.view()).toMatchObject({ phase: "idle", latest: true });
    expect(offered).toBe(0);
  });
  it("GitHub can't be reached: says so, and the weekly check is still due", async () => {
    latest = async () => {
      throw new Error("net::ERR_INTERNET_DISCONNECTED");
    };
    await u.check(false);
    expect(u.view().phase).toBe("idle");
    expect(u.view().error).toMatch(/^Couldn't check for a new version/);
    expect(st.checkedAt).toBe(0);
    expect(offered).toBe(0);
  });
  it("Later: put away until the next weekly check", async () => {
    await u.check(false);
    u.later();
    expect(u.view().phase).toBe("idle");
    expect(u.due()).toBe(false);
    now += WEEK;
    expect(u.due()).toBe(true);
    await u.check(false);
    expect(u.view().phase).toBe("available");
    expect(offered).toBe(2);
  });
  it("Skip this version: the weekly check doesn't offer it again; Check for updates does, and a later version is offered", async () => {
    await u.check(false);
    u.skip();
    expect(st.skipped).toBe("1.6.0");
    expect(u.view().phase).toBe("idle");
    now += WEEK;
    await u.check(false);
    expect(u.view().phase).toBe("idle");
    expect(offered).toBe(1);
    await u.check(true);
    expect(u.view()).toMatchObject({ phase: "available", version: "1.6.0" });
    u.later();
    latest = async () => github("1.6.1");
    await u.check(false);
    expect(u.view()).toMatchObject({ phase: "available", version: "1.6.1" });
  });
  it("Download and install: the file that matches GitHub's size and SHA-256 is run", async () => {
    await u.check(true);
    await u.install();
    expect(ran).toEqual([path.join(dir, "WhatsApp-Edith-Setup-1.6.0.exe")]);
    expect(before).toBe(1);
    expect(u.view()).toMatchObject({ phase: "installing", got: INSTALLER.length, size: INSTALLER.length });
  });
  it("a download that isn't the published file (other bytes, or cut short) is deleted, not run", async () => {
    await u.check(true);
    served = Buffer.from("the installer's bytez");
    await u.install();
    expect(ran).toEqual([]);
    expect(before).toBe(0);
    expect(readdirSync(dir)).toEqual([]);
    expect(u.view().phase).toBe("available");
    expect(u.view().error).toMatch(/isn't the file GitHub lists/);
    served = INSTALLER.subarray(0, 5);
    await u.install();
    expect(ran).toEqual([]);
    expect(readdirSync(dir)).toEqual([]);
    // and it can be tried again
    served = INSTALLER;
    await u.install();
    expect(ran).toHaveLength(1);
    expect(u.view().error).toBe("");
  });
  it("the download fails: says so, nothing is run or left behind", async () => {
    await u.check(true);
    const d = (u as unknown as { deps: { fetchFile: unknown } }).deps;
    d.fetchFile = async (_u: string, file: string) => {
      writeFileSync(file, "half");
      throw new Error("connection lost");
    };
    await u.install();
    expect(ran).toEqual([]);
    expect(existsSync(path.join(dir, "WhatsApp-Edith-Setup-1.6.0.exe"))).toBe(false);
    expect(u.view().error).toMatch(/^Couldn't download/);
  });
  it("nothing is installed that wasn't offered, and not twice at once", async () => {
    await u.install();
    expect(ran).toEqual([]);
    await u.check(true);
    await Promise.all([u.install(), u.install()]);
    expect(ran).toHaveLength(1);
  });
});
