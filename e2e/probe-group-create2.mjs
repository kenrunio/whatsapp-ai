// Read-only: names of WhatsApp Web modules about a new group / loading code on demand (REAL WhatsApp; quit
// WhatsApp AI first). Creates nothing.   node e2e/probe-group-create2.mjs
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
  await page.waitForTimeout(6000);
  out = await page.evaluate(async () => {
    const req0 = window.require;
    const before = Object.keys(req0("__debug").modulesMap).length;
    const res = {};
    try {
      const r0 = req0("WAWebNewGroupFlowLoadable").requireBundle();
      res.returned = r0 && typeof r0.then === "function" ? "promise" : typeof r0;
      if (r0 && typeof r0.then === "function") await Promise.race([r0, new Promise((ok) => setTimeout(ok, 20000))]);
    } catch (e) { res.err = String(e).slice(0, 120); }
    const map0 = req0("__debug").modulesMap;
    res.modulesBefore = before;
    res.modulesAfter = Object.keys(map0).length;
    res.withCreateGroup = [];
    for (const n of Object.keys(map0).filter((x) => /group/i.test(x) && /creat/i.test(x))) {
      try { const m = req0(n); if (typeof m?.createGroup === "function") res.withCreateGroup.push(n + " fn(" + m.createGroup.length + ")"); } catch {}
    }
    res.createJob = (() => { try { const m = req0("WAWebGroupCreateJob"); return m ? Object.keys(m) : null; } catch (e) { return "ERR " + String(e).slice(0, 60); } })();
    return res;
  });
  console.log(JSON.stringify(out));
  out = await page.evaluate(() => {
    const req = window.require;
    const map = req("__debug").modulesMap;
    const all = Object.keys(map);
    const desc = (m) => (m && typeof m === "object") || typeof m === "function" ? Object.fromEntries(Object.keys(m).slice(0, 12).map((k) => [k, typeof m[k] === "function" ? `fn(${m[k].length})` : typeof m[k]])) : typeof m;
    const r = { count: all.length };
    r.newGroup = all.filter((n) => /new.?group|group.?flow|addgroup|groupinfo.*creat/i.test(n)).slice(0, 40);
    r.loaders = all.filter((n) => /^(Bootloader|JSResource|requireDeferred|importNamespace|ifRequired|requireLazy|WAWebLoadable|lazyLoad)/i.test(n)).slice(0, 20);
    r.globals = ["requireLazy", "importNamespace", "__d", "Bootloader"].map((g) => [g, typeof window[g]]);
    for (const n of r.newGroup.slice(0, 15)) { try { r["x:" + n] = desc(req(n)); } catch (e) { r["x:" + n] = "ERR"; } }
    for (const n of r.loaders.slice(0, 6)) { try { r["l:" + n] = desc(req(n)); } catch (e) { r["l:" + n] = "ERR"; } }
    return r;
  });
} catch (e) {
  out.error = String(e);
}
console.log(JSON.stringify(out, null, 1));
await app.close();
