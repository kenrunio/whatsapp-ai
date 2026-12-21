// Read-only: which WhatsApp Web modules create a group, whether they are loaded, and whether loading
// them on demand works (REAL WhatsApp; quit WhatsApp AI first). Creates nothing. Prints module names,
// export names and function lengths only.   node e2e/probe-group-create.mjs
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import electronPath from "electron";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = await electron.launch({ executablePath: electronPath, args: ["."], cwd: root, env: { ...process.env, WA_AI_PROBE: "1", WA_AI_USER_DATA: path.join(process.env.APPDATA, "WhatsApp AI") } });
const page = await app.firstWindow();
let out = {};
try {
  await page.waitForSelector('#pane-side, [aria-label="Chat list"]', { timeout: 90_000 });
  await page.waitForTimeout(6000);
  out = await page.evaluate(async () => {
    const req = window.require;
    const map = req("__debug").modulesMap;
    const names = Object.keys(map).filter((n) => /group/i.test(n) && /creat/i.test(n));
    const r = { requireLazy: typeof window.requireLazy, mods: {} };
    const desc = (m) => Object.fromEntries(Object.keys(m ?? {}).slice(0, 15).map((k) => [k, typeof m[k] === "function" ? `fn(${m[k].length})` : typeof m[k]]));
    for (const n of names.slice(0, 60)) {
      const e = map[n];
      let m = null;
      try { m = req(n); } catch (err) { m = "ERR " + String(err).slice(0, 60); }
      r.mods[n] = { loaded: !!(e && e.factoryFinished), exports: typeof m === "string" ? m : desc(m) };
    }
    // on demand
    for (const n of ["WAWebGroupCreateJob", "WAWebCreateGroupAction"]) {
      r[n] = await new Promise((ok) => {
        const t = setTimeout(() => ok("timeout"), 15000);
        try {
          window.requireLazy([n], (m) => { clearTimeout(t); ok(desc(m)); });
        } catch (err) { clearTimeout(t); ok("ERR " + String(err).slice(0, 80)); }
      });
    }
    return r;
  });
} catch (e) {
  out.error = String(e);
}
console.log(JSON.stringify(out, null, 1));
await app.close();
