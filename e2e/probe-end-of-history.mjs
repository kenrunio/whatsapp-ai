// Read-only: what the REAL WhatsApp Web says about older messages on the phone, per chat (quit WhatsApp AI
// first; npm run build). Tallies each chat's "more on the phone" value and looks for WhatsApp's own names for
// those values. Nothing is sent, asked of the phone, opened, marked read or stored. Counts only.
//   node e2e/probe-end-of-history.mjs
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
  await page.waitForTimeout(15000);
  out = await page.evaluate(() => {
    const r = {};
    const C = window.require("WAWebCollections");
    const chats = C.Chat.getModelsArray().filter((c) => /@(c\.us|g\.us|lid)$/.test(c.id._serialized));
    r.chats = chats.length;
    const tally = {};
    for (const c of chats) {
      const k = String(c.endOfHistoryTransferType);
      tally[k] = (tally[k] ?? 0) + 1;
    }
    r.type = tally;
    // WhatsApp's names for the values: any loaded module with an object holding them
    r.names = null;
    try {
      const dbg = window.require("__debug");
      const ids = Object.keys(dbg.modulesMap ?? {});
      r.modules = ids.length;
      for (const id of ids) {
        const m = dbg.modulesMap[id];
        const ex = m && m.exports;
        if (!ex || typeof ex !== "object") continue;
        for (const v of Object.values(ex)) {
          if (v && typeof v === "object" && "COMPLETE_BUT_MORE_MESSAGES_REMAIN_ON_PRIMARY" in v) {
            r.names = { module: id, values: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === "object" ? JSON.stringify(x) : x])) };
            break;
          }
        }
      }
      // WhatsApp's own on-demand modules: what they export (names and kinds only), and any state they report
      r.onDemand = {};
      for (const id of ids) {
        if (!/HistorySyncOnDemand|OnDemandHistory|HistorySyncGating|SyncGating/i.test(id)) continue;
        const ex = dbg.modulesMap[id]?.exports;
        if (!ex) continue;
        r.onDemand[id] = Object.fromEntries(Object.entries(ex).map(([k, x]) => [k, typeof x === "function" ? `fn${x.length}` : typeof x === "object" ? "obj" : JSON.stringify(x)]));
      }
      try {
        const g = window.require("WAWebSyncGatingUtils");
        r.gate = g.isHistorySyncOnDemandEnabled?.();
      } catch (e) {
        r.gate = String(e);
      }
    } catch (e) {
      r.namesError = String(e);
    }
    return r;
  });
} catch (e) {
  out.error = String(e);
}
console.log(JSON.stringify(out, null, 1));
await app.close();
