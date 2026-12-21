// Read-only look at the installed app's AI search archive: counts only (no names, numbers or text).
// Safe while WhatsApp AI runs (opens the database read-only).   npx electron e2e/probe-archive.cjs
const { app, safeStorage } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const dir = path.join(process.env.APPDATA, "WhatsApp AI");
app.setPath("userData", dir);
app.whenReady().then(() => {
  const out = {};
  try {
    const secrets = JSON.parse(fs.readFileSync(path.join(dir, "secrets.json"), "utf8"));
    const key = safeStorage.decryptString(Buffer.from(secrets.archiveKey, "base64"));
    const Database = require("better-sqlite3-multiple-ciphers");
    const db = new Database(path.join(dir, "archive.db"), { readonly: true });
    db.pragma("cipher='sqlcipher'");
    db.pragma("legacy=4");
    db.pragma(`key="x'${key}'"`);
    const q = (s) => db.prepare(s).all();
    out.total = q("SELECT count(*) n FROM messages")[0].n;
    out.chats = q("SELECT count(*) n FROM chats")[0].n;
    out.chatsWithMessages = q("SELECT count(DISTINCT chat_id) n FROM messages")[0].n;
    out.perChat = q(`SELECT CASE WHEN n=1 THEN '1' WHEN n<=5 THEN '2-5' WHEN n<=20 THEN '6-20' WHEN n<=100 THEN '21-100' WHEN n<=500 THEN '101-500' WHEN n<=2000 THEN '501-2000' ELSE '2000+' END b, count(*) chats, sum(n) msgs FROM (SELECT chat_id, count(*) n FROM messages GROUP BY chat_id) GROUP BY b ORDER BY min(n)`);
    out.top = q("SELECT count(*) n, CAST((strftime('%s','now')*1000 - min(t))/86400000 AS INT) oldestDays FROM messages GROUP BY chat_id ORDER BY n DESC LIMIT 12");
    const firsts = q("SELECT min(t) t FROM messages GROUP BY chat_id HAVING count(*) >= 20 ORDER BY 1").map((r) => r.t);
    out.typical = firsts.length ? new Date(firsts[Math.floor((firsts.length - 1) / 2)]).toISOString().slice(0, 10) : null;
    out.chatsCounted = firsts.length;
    out.earliestByMonth = q("SELECT strftime('%Y-%m', min(t)/1000, 'unixepoch') m, count(*) chats FROM messages GROUP BY chat_id HAVING count(*) >= 20").reduce((o, r) => ((o[r.m] = (o[r.m] || 0) + 1), o), {});
    try {
      const st = JSON.parse(q("SELECT v FROM kv WHERE k='phone.v4.state'")[0]?.v ?? "null");
      if (st) {
        // the chats it counted as finished: how many messages each has, and where each ranks by latest message
        const byLatest = q("SELECT chat_id, max(t) t, count(*) n FROM messages GROUP BY chat_id ORDER BY t DESC");
        out.finishedRanks = st.finished.map((id) => { const i = byLatest.findIndex((r) => r.chat_id === id); return { rankByLatest: i + 1, n: i < 0 ? 0 : byLatest[i].n, kind: id.split("@")[1] }; });
      }
      if (st) out.phoneState = { start: new Date(st.start).toISOString(), layer: st.layer, done: st.done.length, finished: st.finished.length };
      const v1 = JSON.parse(q("SELECT v FROM kv WHERE k='phone.v1.chats'")[0]?.v ?? "null");
      if (v1) out.phoneV1Chats = v1.length;
    } catch (e) { out.phoneStateError = String(e); }
    out.kv = q("SELECT k, CASE WHEN k LIKE '%retry%' OR length(v) > 200 THEN 'len ' || length(v) ELSE v END v FROM kv WHERE k LIKE 'history%' OR k LIKE 'phone%'");
  } catch (e) {
    out.error = String(e);
  }
  console.log(JSON.stringify(out));
  app.quit();
});
