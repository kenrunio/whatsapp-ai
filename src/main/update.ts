// The weekly update check (docs/superpowers/specs/2026-12-31-update-check-design.md): asks GitHub for the
// latest release, offers a newer one in Personal Settings, and on his click downloads its installer, checks
// it against the size and SHA-256 GitHub lists, and runs it. Nothing is downloaded or run without the click.
// The network, the files' folder, the settings and running the installer are handed in (index.ts).

import { createHash } from "node:crypto";
import { createReadStream, rmSync, statSync } from "node:fs";
import path from "node:path";

export const REPO = "kenrunio/whatsapp-ai";
export const WEEK = 7 * 24 * 3600 * 1000;

export interface Release {
  version: string;
  /** the release's text, as written on GitHub (markdown) */
  notes: string;
  name: string;
  size: number;
  sha256: string;
  url: string;
}

export interface UpdateSettings {
  /** check once a week */
  auto: boolean;
  /** when GitHub last answered (epoch ms) */
  checkedAt: number;
  /** the version he chose to skip: the weekly check doesn't offer it again */
  skipped: string;
}

/** What Personal Settings shows. */
export interface UpdateView {
  phase: "idle" | "checking" | "available" | "downloading" | "installing";
  /** the version on offer ("" = none) */
  version: string;
  notes: string;
  /** bytes downloaded, of how many */
  got: number;
  size: number;
  /** what went wrong with the last check or download ("" = nothing) */
  error: string;
  /** the last check found nothing newer */
  latest: boolean;
}

const VERSION = /^\d+\.\d+\.\d+$/;

/** a is a higher version than b */
export function newer(a: string, b: string): boolean {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  }
  return false;
}

/** GitHub's "latest release" answer → the release, or null when it isn't one to offer: a draft or
 *  pre-release, a tag that isn't v<version>, or no installer of exactly that version, at exactly that
 *  release's address in this repository, with a size and a SHA-256. */
export function readRelease(json: unknown, origin = "https://github.com"): Release | null {
  const r = json as Record<string, unknown> | null;
  if (!r || typeof r !== "object" || r.draft !== false || r.prerelease !== false || typeof r.tag_name !== "string") return null;
  const version = r.tag_name.replace(/^v/, "");
  if (r.tag_name !== `v${version}` || !VERSION.test(version)) return null;
  const name = `WhatsApp-Edith-Setup-${version}.exe`;
  const url = `${origin}/${REPO}/releases/download/v${version}/${name}`;
  for (const a of Array.isArray(r.assets) ? (r.assets as Record<string, unknown>[]) : []) {
    if (!a || a.name !== name) continue;
    const sha = /^sha256:([0-9a-f]{64})$/.exec(typeof a.digest === "string" ? a.digest : "");
    if (a.browser_download_url !== url || a.state !== "uploaded" || !sha || !Number.isInteger(a.size) || (a.size as number) <= 0) return null;
    return { version, notes: typeof r.body === "string" ? r.body : "", name, size: a.size as number, sha256: sha[1], url };
  }
  return null;
}

const sha256 = (file: string) =>
  new Promise<string>((resolve, reject) => {
    const h = createHash("sha256");
    createReadStream(file)
      .on("data", (b) => h.update(b))
      .on("error", reject)
      .on("end", () => resolve(h.digest("hex")));
  });

export interface UpdateDeps {
  /** the running version */
  version: string;
  /** where the installer is downloaded to */
  dir: string;
  now(): number;
  settings(): UpdateSettings;
  save(patch: Partial<UpdateSettings>): void;
  /** GitHub's answer for the latest release */
  latest(): Promise<unknown>;
  /** where a release's installer must come from (the end-to-end run has its own) */
  origin?: string;
  /** downloads to the file, saying how many bytes it has so far */
  fetchFile(url: string, file: string, onBytes: (got: number) => void): Promise<void>;
  /** a newer version was found by the weekly check: show it */
  offer(): void;
  /** just before the installer runs */
  beforeInstall?(): void;
  /** runs the checked installer (and quits the app) */
  run(file: string): void;
}

export class Updater {
  private phase: UpdateView["phase"] = "idle";
  private release: Release | null = null;
  private got = 0;
  private error = "";
  private latest = false;

  constructor(private deps: UpdateDeps) {}

  view(): UpdateView {
    return { phase: this.phase, version: this.release?.version ?? "", notes: this.release?.notes ?? "", got: this.got, size: this.release?.size ?? 0, error: this.error, latest: this.latest };
  }

  /** the weekly check is due (a week since GitHub last answered) */
  due(): boolean {
    const s = this.deps.settings();
    return s.auto && this.phase === "idle" && this.deps.now() - s.checkedAt >= WEEK;
  }

  /** Asks GitHub. byHand: Check for updates (also offers a skipped version, and doesn't open anything). */
  async check(byHand: boolean): Promise<void> {
    if (this.phase !== "idle" && this.phase !== "available") return;
    this.phase = "checking";
    this.error = "";
    this.latest = false;
    let rel: Release | null;
    try {
      rel = readRelease(await this.deps.latest(), this.deps.origin);
    } catch (e) {
      // not remembered as checked: the weekly check stays due
      this.phase = this.release ? "available" : "idle";
      this.error = `Couldn't check for a new version: ${String((e as Error)?.message ?? e).slice(0, 200)}`;
      return;
    }
    this.deps.save({ checkedAt: this.deps.now() });
    const offer = !!rel && newer(rel.version, this.deps.version) && (byHand || rel.version !== this.deps.settings().skipped);
    this.release = offer ? rel : null;
    this.phase = offer ? "available" : "idle";
    this.latest = !rel || !newer(rel.version, this.deps.version);
    if (offer && !byHand) this.deps.offer();
  }

  /** Later: put away; the next weekly check offers it again */
  later() {
    if (this.phase !== "available") return;
    this.phase = "idle";
    this.release = null;
    this.error = "";
  }

  /** Skip this version */
  skip() {
    if (this.phase !== "available" || !this.release) return;
    this.deps.save({ skipped: this.release.version });
    this.later();
  }

  /** Download and install: the version on offer, checked before it is run. */
  async install(): Promise<void> {
    const rel = this.release;
    if (this.phase !== "available" || !rel) return;
    this.phase = "downloading";
    this.error = "";
    this.got = 0;
    const file = path.join(this.deps.dir, rel.name);
    const fail = (msg: string) => {
      rmSync(file, { force: true });
      this.error = msg;
      this.phase = "available";
    };
    try {
      await this.deps.fetchFile(rel.url, file, (got) => (this.got = got));
    } catch (e) {
      return fail(`Couldn't download version ${rel.version}: ${String((e as Error)?.message ?? e).slice(0, 200)}`);
    }
    let same = false;
    try {
      same = statSync(file).size === rel.size && (await sha256(file)) === rel.sha256;
    } catch {
      // not there or not readable: not the file
    }
    if (!same) return fail(`The download isn't the file GitHub lists for version ${rel.version} (its size or SHA-256 differs), so it was deleted and not run. Try again.`);
    this.got = rel.size;
    this.deps.beforeInstall?.();
    this.phase = "installing";
    this.deps.run(file);
  }
}
