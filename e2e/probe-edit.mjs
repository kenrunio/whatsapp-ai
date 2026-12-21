// Read-only: which WhatsApp Web modules edit a sent message, and their exports (REAL WhatsApp; quit
// WhatsApp AI first). Prints module names, export names and function lengths only.
//   node e2e/probe-edit.mjs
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
  out = await page.evaluate(() => {
    const req = window.require;
    const names = Object.keys(req("__debug").modulesMap).filter((n) => /^WAWeb.*(Edit|edit)/.test(n) && /Msg|Message|Send|Action/.test(n));
    const r = {};
    for (const n of names.slice(0, 80)) {
      try {
        const m = req(n);
        r[n] = Object.fromEntries(Object.keys(m ?? {}).slice(0, 20).map((k) => [k, typeof m[k] === "function" ? `fn(${m[k].length})` : typeof m[k]]));
      } catch (e) {
        r[n] = "ERR " + String(e).slice(0, 60);
      }
    }
    const cmd = req("WAWebCmd").Cmd;
    r.cmdEdit = Object.keys(Object.getPrototypeOf(cmd)).concat(Object.keys(cmd)).filter((k) => /edit/i.test(k));
    return r;
  });
} catch (e) {
  out.error = String(e);
}
console.log(JSON.stringify(out, null, 1));
await app.close();
