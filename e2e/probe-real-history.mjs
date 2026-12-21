// Runs the page script's history read ("messages" with loadEarlier) on 5 chats of the REAL WhatsApp Web, as
// the app does (quit WhatsApp AI first; npm run build). Nothing is sent, opened or marked read; nothing is
// stored. Prints counts only: how many messages came back, and how many stay in WhatsApp's memory 20 s on.
//   node e2e/probe-real-history.mjs
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import electronPath from "electron";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = await electron.launch({ executablePath: electronPath, args: ["--js-flags=--expose-gc", "."], cwd: root, env: { ...process.env, WA_AI_PROBE: "1", WA_AI_USER_DATA: path.join(process.env.APPDATA, "WhatsApp AI") } });
const page = await app.firstWindow();
let out = {};
try {
  await page.waitForSelector('#pane-side, [aria-label="Chat list"]', { timeout: 90_000 });
  await page.waitForTimeout(8000);
  out = await page.evaluate(async () => {
    const name = Object.keys(window).find((k) => k.startsWith("__waai_") && typeof window[k]?.call === "function");
    if (!name) return { error: "page script not found" };
    const api = window[name];
    const C = window.require("WAWebCollections");
    const heap = () => (window.gc?.(), Math.round(performance.memory.usedJSHeapSize / 1e6));
    const r = { heapStart: heap(), msgStart: C.Msg.getModelsArray().length, chats: [] };
    const chats = C.Chat.getModelsArray().filter((c) => !c.archive && /@(c\.us|g\.us|lid)$/.test(c.id._serialized) && !c.active).slice(0, 5);
    for (const c of chats) {
      const row = { before: c.msgs.length };
      const t = Date.now();
      try {
        const msgs = await api.call("messages", c.id._serialized, { sinceMs: 0, loadEarlier: true, max: 20000 });
        const ts = msgs.map((m) => m.t).filter(Boolean);
        Object.assign(row, { got: msgs.length, ms: Date.now() - t, oldestDaysAgo: ts.length ? Math.round((Date.now() - Math.min(...ts)) / 86400000) : null, rightAfter: c.msgs.length });
      } catch (e) {
        row.error = String(e?.message ?? e).slice(0, 150);
      }
      r.chats.push(row);
    }
    await new Promise((ok) => setTimeout(ok, 20_000));
    chats.forEach((c, i) => (r.chats[i].after20s = c.msgs.length));
    r.msgEnd = C.Msg.getModelsArray().length;
    r.heapEnd = heap();
    return r;
  });
} catch (e) {
  out.error = String(e);
}
console.log(JSON.stringify(out));
await app.close();
