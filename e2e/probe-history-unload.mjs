// Check on the REAL WhatsApp Web (quit WhatsApp AI first): memory cost of loading a big chat's older
// messages with loadEarlierMsgs({ chat }), and whether letting them go again frees it. Changes only what
// WhatsApp Web holds in memory (nothing sent, opened or marked read). Prints counts only.
//   node e2e/probe-history-unload.mjs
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
    const req = window.require;
    const L = req("WAWebChatLoadMessages");
    const C = req("WAWebCollections");
    const gc = () => (typeof window.gc === "function" ? window.gc() : null);
    const heap = () => (gc(), Math.round(performance.memory.usedJSHeapSize / 1e6));
    const r = { hasGc: typeof window.gc, heapStart: heap(), totalStart: C.Msg.getModelsArray().length, chats: [] };
    const pick = C.Chat.getModelsArray().filter((c) => !c.archive && /@(c\.us|g\.us|lid)$/.test(c.id?._serialized ?? "") && c.msgs.length <= 2).slice(0, 4);
    const t0 = Date.now();
    for (const c of pick) {
      const before = c.msgs.length;
      let rounds = 0;
      for (; rounds < 120; rounds++) {
        const ret = await L.loadEarlierMsgs({ chat: c }).catch(() => null);
        if (!Array.isArray(ret) || !ret.length) break;
      }
      r.chats.push({ before, rounds, after: c.msgs.length, noEarlier: c.msgs.msgLoadState?.noEarlierMsgs });
    }
    r.loadMs = Date.now() - t0;
    r.totalLoaded = C.Msg.getModelsArray().length;
    r.heapLoaded = heap();
    // let the older ones go again: keep each chat's newest message, as before
    for (const c of pick) {
      const all = c.msgs.getModelsArray();
      const old = all.slice(0, -1);
      try { c.msgs.remove(old); } catch (e) { r.removeErr = String(e).slice(0, 120); }
      try { C.Msg.remove(old); } catch (e) { r.removeMsgErr = String(e).slice(0, 120); }
      try { if (c.msgs.msgLoadState) c.msgs.msgLoadState.noEarlierMsgs = false; } catch (e) { r.stateErr = String(e).slice(0, 120); }
    }
    await new Promise((ok) => setTimeout(ok, 3000));
    r.totalAfterRemove = C.Msg.getModelsArray().length;
    r.chatsAfterRemove = pick.map((c) => c.msgs.length);
    r.heapAfterRemove = heap();
    // can older messages still be loaded afterwards (as when he scrolls up)?
    const again = await L.loadEarlierMsgs({ chat: pick[0] }).catch((e) => String(e).slice(0, 100));
    r.reloadAfterRemove = Array.isArray(again) ? again.length : again ?? null;
    return r;
  });
} catch (e) {
  out.error = String(e);
}
console.log(JSON.stringify(out, null, 2));
await app.close();
