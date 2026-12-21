// Read-only: how far back WhatsApp Web's own local store goes for each chat (quit WhatsApp AI first;
// npm run build), to compare with what AI search kept. Asks WhatsApp's database for each chat's oldest
// message; nothing is asked of the phone, sent, opened or stored. Counts and months only.
//   node e2e/probe-local-store.mjs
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
  out = await page.evaluate(async () => {
    const r = {};
    const C = window.require("WAWebCollections");
    const u = window.require("WAWebNonMessageDataRequestHistorySyncOnDemandUtils");
    const chats = C.Chat.getModelsArray().filter((c) => /@(c\.us|g\.us|lid)$/.test(c.id._serialized));
    r.chats = chats.length;
    const byMonth = {}, byType = {};
    let errors = 0, none = 0;
    r.firstError = null;
    const rows = [];
    for (const c of chats) {
      let t = 0;
      try {
        const m = await u.getOldestMsgInChatFromDB(c.id);
        t = m ? Number(m.t) : 0;
      } catch (e) {
        errors++;
        r.firstError ??= String(e).slice(0, 200);
        continue;
      }
      if (!t) { none++; continue; }
      const mo = new Date(t * 1000).toISOString().slice(0, 7);
      byMonth[mo] = (byMonth[mo] ?? 0) + 1;
      const k = String(c.endOfHistoryTransferType);
      (byType[k] ??= []).push(mo);
      rows.push({ id: c.id._serialized, t });
    }
    r.errors = errors; r.noMessages = none;
    r.oldestByMonth = Object.fromEntries(Object.entries(byMonth).sort());
    r.byTypeMedianMonth = Object.fromEntries(Object.entries(byType).map(([k, v]) => [k, { chats: v.length, median: v.sort()[Math.floor((v.length - 1) / 2)], oldest: v[0] }]));
    try { r.earliest = String(window.require("WAWebUserPrefsHistorySync").getHistorySyncEarliestDate?.()); } catch (e) { r.earliest = String(e); }
    try {
      const g = window.require("WAWebHistorySyncProgressGetters");
      r.progress = Object.fromEntries(Object.keys(g).map((k) => { try { return [k, typeof g[k] === "function" && g[k].length === 0 ? JSON.stringify(g[k]()) : typeof g[k]]; } catch (e) { return [k, "err"]; } }));
    } catch (e) { r.progress = String(e); }
    window.__rows = rows;
    return r;
  });
  // kept out of the printout: per-chat ids, for comparing with the archive on this PC only
  const rows = await page.evaluate(() => window.__rows);
  const fs = await import("node:fs");
  fs.writeFileSync(process.argv[2] ?? path.join(root, "out-local-store.json"), JSON.stringify(rows));
} catch (e) {
  out.error = String(e);
}
console.log(JSON.stringify(out, null, 1));
await app.close();
