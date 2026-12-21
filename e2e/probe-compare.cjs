// Read-only: per chat, WhatsApp Web's oldest local message (from probe-local-store.mjs's file) against the
// archive's oldest. Counts only.   npx electron e2e/probe-compare.cjs <local-store.json>
const { app, safeStorage } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const dir = path.join(process.env.APPDATA, "WhatsApp AI");
app.setPath("userData", dir);
app.whenReady().then(() => {
  const out = {};
  try {
    const rows = JSON.parse(fs.readFileSync(process.argv[process.argv.length - 1], "utf8"));
    const secrets = JSON.parse(fs.readFileSync(path.join(dir, "secrets.json"), "utf8"));
    const key = safeStorage.decryptString(Buffer.from(secrets.archiveKey, "base64"));
    const Database = require("better-sqlite3-multiple-ciphers");
    const db = new Database(path.join(dir, "archive.db"), { readonly: true });
    db.pragma("cipher='sqlcipher'");
    db.pragma("legacy=4");
    db.pragma(`key="x'${key}'"`);
    const mine = new Map(db.prepare("SELECT chat_id, min(t) t, count(*) n FROM messages GROUP BY chat_id").all().map((r) => [r.chat_id, r]));
    let same = 0, waOlder = 0, archiveOlder = 0, notInArchive = 0;
    const gapDays = [];
    for (const r of rows) {
      const a = mine.get(r.id);
      if (!a) { notInArchive++; continue; }
      const d = (a.t - r.t * 1000) / 86400000; // > 0: WhatsApp's store goes further back
      if (d > 2) { waOlder++; gapDays.push(Math.round(d)); }
      else if (d < -2) archiveOlder++;
      else same++;
    }
    gapDays.sort((x, y) => x - y);
    out.chatsInWhatsApp = rows.length;
    out.same = same; out.whatsAppGoesFurtherBack = waOlder; out.archiveGoesFurtherBack = archiveOlder; out.notInArchive = notInArchive;
    out.gapDays = { median: gapDays[Math.floor(gapDays.length / 2)], max: gapDays[gapDays.length - 1], over30: gapDays.filter((d) => d > 30).length };
  } catch (e) {
    out.error = String(e);
  }
  console.log(JSON.stringify(out));
  app.quit();
});
