// Read-only: how WhatsApp Web's chat list fills in after it starts (quit WhatsApp AI first; npm run build):
// the number of chats it holds, second by second, from the moment the chat list shows. Counts only.
//   node e2e/probe-chat-loading.mjs
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import electronPath from "electron";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = await electron.launch({ executablePath: electronPath, args: ["."], cwd: root, env: { ...process.env, WA_AI_PROBE: "1", WA_AI_USER_DATA: path.join(process.env.APPDATA, "WhatsApp AI") } });
const page = await app.firstWindow();
const seen = [];
try {
  const t0 = Date.now();
  // from before the chat list shows: the page's modules may not be there yet
  for (let i = 0; i < 60; i++) {
    const n = await page
      .evaluate(() => {
        try {
          const cs = window.require("WAWebCollections").Chat.getModelsArray();
          const k = {};
          for (const c of cs) k[String(c.endOfHistoryTransferType)] = (k[String(c.endOfHistoryTransferType)] ?? 0) + 1;
          return { chats: cs.length, list: !!document.querySelector('#pane-side, [aria-label="Chat list"]'), types: k };
        } catch {
          return null;
        }
      })
      .catch(() => null);
    seen.push({ s: Math.round((Date.now() - t0) / 1000), ...(n ?? { chats: null }) });
    await page.waitForTimeout(1000);
  }
} catch (e) {
  seen.push({ error: String(e) });
}
let last = "";
for (const r of seen) {
  const line = JSON.stringify({ chats: r.chats, list: r.list, types: r.types });
  if (line !== last) console.log(r.s + "s", line);
  last = line;
}
await app.close();
