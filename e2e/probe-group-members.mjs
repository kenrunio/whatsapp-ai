// Read-only: does the members check see him as the only member of his summaries / assistant group?
// (quit WhatsApp AI first; npm run build). Prints counts and yes/no only (no names or numbers).
//   node e2e/probe-group-members.mjs
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import electronPath from "electron";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(process.env.APPDATA, "WhatsApp AI");
const s = JSON.parse(fs.readFileSync(path.join(dir, "settings.json"), "utf8"));
const groups = { summary: s.summary?.groupId, assistant: s.assistant?.groupId };
const app = await electron.launch({ executablePath: electronPath, args: ["."], cwd: root, env: { ...process.env, WA_AI_PROBE: "1", WA_AI_USER_DATA: dir } });
const page = await app.firstWindow();
let out = {};
try {
  await page.waitForSelector('#pane-side, [aria-label="Chat list"]', { timeout: 90_000 });
  await page.waitForTimeout(10000);
  out = await page.evaluate((groups) => {
    const wid = (w) => (w ? (typeof w === "string" ? w : w._serialized || "") : "");
    const M = window.require("WAWebUserPrefsMeUser");
    const me = { pn: wid(M.getMaybeMePnUser?.()), lid: wid(M.getMaybeMeLidUser?.()) };
    const C = window.require("WAWebCollections");
    const r = { mePn: !!me.pn, meLid: !!me.lid };
    for (const [k, id] of Object.entries(groups)) {
      if (!id) continue;
      const gm = C.WAWebGroupMetadataCollection?.get?.(id) || C.Chat.get(id)?.groupMetadata;
      const ps = gm?.participants?.getModelsArray?.() ?? [];
      r[k] = {
        chat: !!C.Chat.get(id),
        meta: !!gm,
        members: ps.length,
        kinds: ps.map((p) => wid(p.id).split("@")[1]),
        isMePn: ps.map((p) => wid(p.id) === me.pn),
        isMeLid: ps.map((p) => wid(p.id) === me.lid),
      };
    }
    return r;
  }, groups);
} catch (e) {
  out.error = String(e);
}
console.log(JSON.stringify(out, null, 1));
await app.close();
