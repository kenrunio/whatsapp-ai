// Read-only: prints the parts of WhatsApp Web's own code that build "older messages from the phone"
// requests (for the page size and fields). Quit WhatsApp AI first.   node e2e/probe-sync-source.mjs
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
  await page.waitForTimeout(5000);
  out = await page.evaluate(() => {
    const r = {};
    const src = (f) => (typeof f === "function" ? f.toString() : "");
    const req = window.require("WAWebSendNonMessageDataRequest");
    r.send = src(req.sendPeerDataOperationRequest).slice(0, 3000);
    // modules whose code mentions the on-demand request's fields
    const ids = Object.keys(window.require("__debug").modulesMap ?? {});
    const hits = [];
    for (const id of ids) {
      if (!/History|Sync|PeerData|OnDemand/i.test(id)) continue;
      let m;
      try { m = window.require(id); } catch { continue; }
      for (const [k, v] of Object.entries(m ?? {})) {
        const s = src(v);
        const i = s.search(/onDemandMsgCount|OnDemand|oldestMsgTimestamp/);
        if (i >= 0) hits.push({ id, k, at: s.slice(Math.max(0, i - 600), i + 900) });
      }
    }
    r.hits = hits.slice(0, 8);
    for (const id of ["WAWebNonMessageDataRequestHistorySyncOnDemandUtils", "WAWebPeerDataService"]) {
      try {
        const m = window.require(id);
        r[id] = Object.fromEntries(Object.entries(m).map(([k, v]) => [k, src(v).slice(0, 2500)]));
      } catch (e) { r[id] = String(e); }
    }
    r.ab = (() => { try { return window.require("WAWebABProps").getABPropConfigValue("history_sync_on_demand_time_boundary_days_desktops"); } catch (e) { return String(e); } })();
    r.isWindows = (() => { try { return window.require("WAWebEnvironment").isWindows; } catch (e) { return String(e); } })();
    r.enabled = (() => { try { return window.require("WAWebSyncGatingUtils").isHistorySyncOnDemandEnabled(); } catch (e) { return String(e); } })();
    r.moduleNames = ids.filter((id) => /OnDemand|PeerData/i.test(id)).slice(0, 40);
    return r;
  });
} catch (e) {
  out.error = String(e);
}
console.log(JSON.stringify(out, null, 1));
await app.close();
