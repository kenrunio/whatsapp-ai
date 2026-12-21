// Checks how loading a chat's older messages works in the REAL, signed-in WhatsApp Web, using the
// installed app's profile (%APPDATA%\WhatsApp AI — quit WhatsApp AI first). Read-only: it opens no
// chat, sends nothing, marks nothing read. Prints only counts, types and error messages — never
// message text, chat names or numbers. Output also goes to e2e/out/probe-history.json.
//   npm run build && node e2e/probe-history.mjs
import { mkdirSync, writeFileSync } from "node:fs";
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
    const r = { chats: [] };
    const req = window.require;
    const L = req("WAWebChatLoadMessages");
    r.exports = Object.keys(L);
    r.loadEarlierLength = L.loadEarlierMsgs?.length;
    // the module's own code, to see what loadEarlierMsgs reads from its argument (code only, no data)
    try {
      const m = req("__debug").modulesMap["WAWebChatLoadMessages"];
      const f = m?.factory ?? m?.f ?? m;
      const src = String(typeof f === "function" ? f : JSON.stringify(Object.keys(m ?? {})));
      const i = src.indexOf("pendingInitialLoading");
      r.moduleSource = src.slice(Math.max(0, i - 2500), i + 1500);
    } catch (e) {
      r.moduleSourceError = String(e).slice(0, 120);
    }
    const C = req("WAWebCollections");
    const chats = C.Chat.getModelsArray();
    r.msgTotalBefore = C.Msg.getModelsArray().length;
    // three ordinary chats (people or groups, not archived) with only a message or two in memory
    const pick = chats.filter((c) => !c.archive && /@(c\.us|g\.us|lid)$/.test(c.id?._serialized ?? "") && c.msgs.length <= 2).slice(0, 3);
    for (const c of pick) {
      const row = { group: !!c.isGroup, before: c.msgs.length, noEarlier: c.msgs.msgLoadState?.noEarlierMsgs, tries: [] };
      for (const [label, call] of [
        ["({chat})", () => L.loadEarlierMsgs({ chat: c })],
        ["({chat, msgs})", () => L.loadEarlierMsgs({ chat: c, msgs: c.msgs })],
        ["(msgs)", () => L.loadEarlierMsgs(c.msgs)],
      ]) {
        const t = { label };
        try {
          const ret = await Promise.race([call(), new Promise((_, no) => setTimeout(() => no(new Error("timeout 20s")), 20_000))]);
          t.returned = Array.isArray(ret) ? `array(${ret.length})` : ret === undefined ? "undefined" : typeof ret;
          if (Array.isArray(ret) && ret[0]) t.returnedInChat = ret.filter((m) => c.msgs.get(m.id)).length;
        } catch (e) {
          t.error = String(e?.message ?? e).slice(0, 160);
        }
        t.after = c.msgs.length;
        t.noEarlier = c.msgs.msgLoadState?.noEarlierMsgs;
        row.tries.push(t);
      }
      // keep going with whichever form worked, to see how far back it reaches
      let rounds = 0;
      for (; rounds < 30; rounds++) {
        const n = c.msgs.length;
        try {
          const ret = await L.loadEarlierMsgs({ chat: c, msgs: c.msgs });
          if (c.msgs.length === n && !(Array.isArray(ret) && ret.length)) break;
        } catch {
          break;
        }
      }
      row.rounds = rounds;
      row.final = c.msgs.length;
      const ts = c.msgs.getModelsArray().map((m) => m.t).filter(Boolean);
      row.oldestDaysAgo = ts.length ? Math.round((Date.now() / 1000 - Math.min(...ts)) / 86400) : null;
      r.chats.push(row);
    }
    r.msgTotalAfter = C.Msg.getModelsArray().length;
    return r;
  });
} catch (e) {
  out.error = String(e);
}
mkdirSync(path.join(root, "e2e", "out"), { recursive: true });
writeFileSync(path.join(root, "e2e", "out", "probe-history.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
await app.close();
