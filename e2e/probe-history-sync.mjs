// Asks the REAL WhatsApp Web about older history on the phone (quit WhatsApp AI first; npm run build).
// Without --request: read-only: what the phone-request module offers, and how many chats say the phone
// has more. With --request: for ONE chat (the busiest that says the phone has more) it asks the phone for
// older messages, as WhatsApp Web's "get older messages from your phone" does, then loads them. Nothing is
// sent to anyone, opened, marked read or stored. Prints counts only (no names, numbers or text).
//   node e2e/probe-history-sync.mjs [--request]
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import electronPath from "electron";

const request = process.argv.includes("--request");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = await electron.launch({ executablePath: electronPath, args: ["."], cwd: root, env: { ...process.env, WA_AI_PROBE: "1", WA_AI_USER_DATA: path.join(process.env.APPDATA, "WhatsApp AI") } });
const page = await app.firstWindow();
let out = {};
try {
  await page.waitForSelector('#pane-side, [aria-label="Chat list"]', { timeout: 90_000 });
  await page.waitForTimeout(8000);
  out = await page.evaluate(async (request) => {
    const r = {};
    const mod = (n) => {
      try {
        return window.require(n);
      } catch {
        return null;
      }
    };
    const req = mod("WAWebSendNonMessageDataRequest");
    r.module = req ? Object.keys(req).map((k) => `${k}:${typeof req[k]}${typeof req[k] === "function" ? req[k].length : ""}`) : "absent";
    const C = window.require("WAWebCollections");
    const chats = C.Chat.getModelsArray().filter((c) => /@(c\.us|g\.us|lid)$/.test(c.id._serialized));
    const tally = {};
    for (const c of chats) {
      const k = `${c.endOfHistoryTransferType}/${c.endOfHistoryTransfer}`;
      tally[k] = (tally[k] ?? 0) + 1;
    }
    r.chats = chats.length;
    r.endOfHistory = tally; // "type/flag": how many chats
    const oldest = (c) => {
      const ts = c.msgs.getModelsArray().map((m) => m.t).filter(Boolean);
      return ts.length ? Math.round((Date.now() / 1000 - Math.min(...ts)) / 86400) : null;
    };
    const loadAll = async (c) => {
      const load = window.require("WAWebChatLoadMessages").loadEarlierMsgs;
      for (let i = 0; i < 200; i++) {
        const got = await load({ chat: c }).catch(() => null);
        if (!got || !got.length) break;
      }
    };
    if (!request || !req) return r;
    const pick = chats.filter((c) => c.endOfHistoryTransferType === 0 && !c.active).sort((a, b) => b.msgs.length - a.msgs.length)[0];
    if (!pick) return { ...r, request: "no chat says the phone has more" };
    await loadAll(pick);
    const s = { before: { msgs: pick.msgs.length, oldestDaysAgo: oldest(pick) } };
    const fn = req.sendPeerDataOperationRequest;
    try {
      s.answer = String(await Promise.race([fn(3, { chatId: pick.id }), new Promise((_, no) => setTimeout(() => no(new Error("no answer in 30 s")), 30_000))])).slice(0, 120);
    } catch (e) {
      s.error = String(e?.message ?? e).slice(0, 200);
    }
    // the phone sends the history in the background: watch, then load what arrived
    const seen = [];
    for (let i = 0; i < 24; i++) {
      await new Promise((ok) => setTimeout(ok, 10_000));
      await loadAll(pick);
      seen.push({ s: (i + 1) * 10, msgs: pick.msgs.length, oldestDaysAgo: oldest(pick), type: pick.endOfHistoryTransferType });
    }
    s.after = seen;
    return { ...r, request: s };
  }, request);
} catch (e) {
  out.error = String(e);
}
console.log(JSON.stringify(out, null, 1));
await app.close();
