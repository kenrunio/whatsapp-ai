// Read-only: WhatsApp Web's own brake on asking the phone for older messages (quit WhatsApp AI first;
// npm run build): failure count, whether sending is off, its limits, requests in flight. Nothing is sent.
//   node e2e/probe-on-demand-state.mjs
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
    const r = {};
    const ab = (k) => { try { return window.require("WAWebABProps").getABPropConfigValue(k); } catch (e) { return String(e); } };
    for (const k of ["history_sync_on_demand_failure_limit", "history_sync_on_demand_cooldown_sec", "history_sync_on_demand_time_boundary_days_desktops"]) r[k] = ab(k);
    const show = (v, depth = 0) => {
      if (v == null || typeof v !== "object") return typeof v === "function" ? "fn" : v;
      if (depth > 1) return "obj";
      const o = {};
      for (const k of Object.getOwnPropertyNames(v)) { try { o[k] = show(v[k], depth + 1); } catch { o[k] = "?"; } }
      if (typeof v.size === "number") o.size = v.size;
      return o;
    };
    try {
      const u = window.require("WAWebNonMessageDataRequestHistorySyncOnDemandUtils");
      r.utils = {};
      for (const k of Object.keys(u)) r.utils[k] = typeof u[k] === "function" ? "fn" : show(u[k]);
      r.utilsSrc = Object.keys(u).filter((k) => typeof u[k] === "function").map((k) => k + ": " + u[k].toString().slice(0, 400));
    } catch (e) { r.utils = String(e); }
    try {
      const a = window.require("WAWebHistorySyncOnDemandAction");
      r.action = Object.keys(a).map((k) => k + ": " + (typeof a[k] === "function" ? a[k].toString().slice(0, 600) : typeof a[k]));
    } catch (e) { r.action = String(e); }
    return r;
  });
} catch (e) {
  out.error = String(e);
}
console.log(JSON.stringify(out, null, 1));
await app.close();
