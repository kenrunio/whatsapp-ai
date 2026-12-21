// Read-only: where WhatsApp Web checks its brake on asking the phone, and what its on-demand events offer
// (quit WhatsApp AI first; npm run build). Prints code fragments of WhatsApp's own modules. Nothing is sent.
//   node e2e/probe-on-demand-src.mjs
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
  out = await page.evaluate(() => {
    const r = { hits: {} };
    const map = window.require("__debug").modulesMap ?? {};
    for (const id of Object.keys(map)) {
      const f = map[id]?.factory;
      if (typeof f !== "function") continue;
      const src = f.toString();
      for (const word of ["disableRequestSending", "handleHistorySyncOnDemandFailure", "handleHistorySyncOnDemandSuccess", "triggerErrorHistorySyncOd", "errorHistorySyncOd", "inFlightHistorySyncOnDemandRequests"]) {
        let i = src.indexOf(word);
        let n = 0;
        while (i >= 0 && n < 3) {
          (r.hits[id] ??= []).push(src.slice(Math.max(0, i - 300), i + (id === "WAWebConversationLoadMoreMessagesHistorySync" ? 2500 : 300)));
          i = src.indexOf(word, i + word.length);
          n++;
        }
      }
    }
    r.timeoutMs = (() => { try { return window.require("WAWebABProps").getABPropConfigValue("history_sync_on_demand_timeout_ms"); } catch (e) { return String(e); } })();
    try {
      const ev = window.require("WAWebHistorySyncOnDemandEvents").WAWebHistorySyncOnDemandEvents;
      const proto = Object.getPrototypeOf(ev);
      r.events = [...Object.getOwnPropertyNames(ev), ...Object.getOwnPropertyNames(proto)].map((k) => k + ": " + (typeof ev[k] === "function" ? ev[k].toString().slice(0, 200) : typeof ev[k]));
    } catch (e) { r.events = String(e); }
    return r;
  });
} catch (e) {
  out.error = String(e);
}
console.log(JSON.stringify(out, null, 1));
await app.close();
