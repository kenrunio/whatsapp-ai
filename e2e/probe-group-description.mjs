// Read-only: how WhatsApp Web itself sets a group's description (quit WhatsApp Edith first; npm run build).
// Prints code fragments of WhatsApp's own modules only: no names, numbers or text. Nothing is sent or changed.
//   node e2e/probe-group-description.mjs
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
  await page.waitForTimeout(8000);
  out = await page.evaluate(async () => {
    const r = { job: null, callers: {} };
    const map = window.require("__debug").modulesMap ?? {};
    r.job = map.WAWebGroupModifyInfoJob?.factory?.toString().slice(0, 7000) ?? "absent";
    try { const m = window.require("WAWebGroupModifyInfoJob"); r.fns = Object.fromEntries(Object.keys(m).map((k) => [k, String(m[k]).slice(0, 3000)])); } catch (e) { r.fns = String(e); }
    r.mapKeys = Object.keys(map.WAWebGroupModifyInfoJob ?? {});
    try { r.exports = Object.keys(window.require("WAWebGroupModifyInfoJob")).map((k) => `${k}:${window.require("WAWebGroupModifyInfoJob")[k]?.length}`); } catch (e) { r.exports = String(e); }
    for (const id of Object.keys(map)) {
      if (id === "WAWebGroupModifyInfoJob") continue;
      const f = map[id]?.factory;
      if (typeof f !== "function") continue;
      const src = f.toString();
      let i = src.indexOf("setGroupDescription");
      let n = 0;
      while (i >= 0 && n < 2 && Object.keys(r.callers).length < 6) {
        (r.callers[id] ??= []).push(src.slice(Math.max(0, i - 500), i + 400));
        i = src.indexOf("setGroupDescription", i + 10);
        n++;
      }
    }
    // the function's body sits behind a wrapper: read it from WhatsApp's own script files
    r.scripts = [];
    const urls = [...new Set(performance.getEntriesByType("resource").map((e) => e.name).filter((u) => /\.js(\?|$)/.test(u)))];
    r.scriptCount = urls.length;
    for (const u of urls) {
      let src = "";
      try { src = await (await fetch(u)).text(); } catch { continue; }
      for (const word of ["setGroupDescription", "SetDescriptionRPC", "sendSetDescriptionRPC"]) {
        let i = src.indexOf(word);
        let n = 0;
        while (i >= 0 && n < 6 && r.scripts.length < 24) {
          r.scripts.push({ word, at: i, text: src.slice(Math.max(0, i - 900), i + 1300) });
          i = src.indexOf(word, i + 1300);
          n++;
        }
      }
    }
    return r;
  });
} catch (e) {
  out.error = String(e);
}
console.log(JSON.stringify(out, null, 1));
await app.close();
