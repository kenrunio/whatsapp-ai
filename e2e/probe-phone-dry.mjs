// Runs the app's own phone pass as a DRY RUN on the real WhatsApp (quit WhatsApp AI first; npm run build):
// every step but asking the phone, nothing about the pass saved. Its diary goes to phone-pass-dry.log in the
// data folder (counts and kinds only). Otherwise the app runs as usual meanwhile.
//   node e2e/probe-phone-dry.mjs
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import electronPath from "electron";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(process.env.APPDATA, "WhatsApp AI");
const file = path.join(dir, "phone-pass-dry.log");
fs.rmSync(file, { force: true });
const app = await electron.launch({ executablePath: electronPath, args: ["."], cwd: root, env: { ...process.env, WA_AI_PHONE_DRY: "1", WA_AI_USER_DATA: dir } });
const t0 = Date.now();
const errs = [];
app.process().stderr?.on("data", (d) => errs.push(String(d)));
let text = "";
while (Date.now() - t0 < 240_000) {
  await new Promise((r) => setTimeout(r, 3000));
  text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  if (/"end":true/.test(text)) break;
}
await app.close();
const lines = text.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
console.log("stderr:", errs.join("").split("\n").filter((l) => /error|Error|older|assistant/.test(l)).slice(0, 8).join("\n"));
console.log("lines", lines.length, "seconds", Math.round((Date.now() - t0) / 1000));
for (const l of lines.filter((l) => l.startup || l.pass || l.pool !== undefined || l.end || l.wait).slice(0, 16)) console.log(JSON.stringify(l));
const chats = lines.filter((l) => l.chat);
const by = {};
for (const l of chats) {
  const k = `${l.res} kind=${l.kind} more=${l.more} err=${l.error ?? ""}`;
  (by[k] ??= { n: 0, ms: 0 }).n++;
  by[k].ms += l.ms;
}
for (const [k, v] of Object.entries(by)) console.log(k, "→", v.n, "chats, avg", Math.round(v.ms / v.n), "ms");
console.log("first 5:", JSON.stringify(chats.slice(0, 5)));
