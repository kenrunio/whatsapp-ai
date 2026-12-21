// Checks what background reading relies on in the REAL, signed-in WhatsApp Web's internals, using the
// installed app's profile (%APPDATA%\WhatsApp AI — quit WhatsApp AI first). Read-only: it opens no
// chat, sends nothing, marks nothing. Prints only module names, property names, types and counts —
// never message text, chat names or numbers. Output also goes to e2e/out/probe-internals.json.
//   npm run build && node e2e/probe-internals.mjs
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
  out = await page.evaluate(() => {
    const r = {};
    const shape = (o, depth = 0) => {
      if (o === null) return "null";
      const t = typeof o;
      if (t !== "object") return t === "function" ? "fn" : t;
      if (Array.isArray(o)) return `array(${o.length})`;
      if (depth > 0) return `object{${Object.keys(o).filter((k) => !/[@\d]{6}/.test(k)).slice(0, 12).join(",")}}`;
      const s = {};
      let keys = [];
      for (let p = o; p && p !== Object.prototype && keys.length < 400; p = Object.getPrototypeOf(p)) keys.push(...Object.getOwnPropertyNames(p));
      keys = [...new Set(keys)].filter((k) => !/^(constructor|__)/.test(k)).slice(0, 300);
      for (const k of keys) {
        try {
          s[k] = shape(o[k], depth + 1);
        } catch {
          s[k] = "throws";
        }
      }
      return s;
    };
    const req = window.require;
    r.requireType = typeof req;
    let debugMap = null;
    try {
      debugMap = req("__debug").modulesMap;
    } catch (e) {
      r.debugError = String(e).slice(0, 120);
    }
    r.modulesCount = debugMap ? Object.keys(debugMap).length : 0;
    r.modulesOfInterest = debugMap
      ? Object.keys(debugMap)
          .filter((n) => /^WAWeb(Collections|Msg|Chat|Contact|Group|Send|Cmd|ChatState|Reaction|UserPrefs|Wid|Conn|Socket|Mark|Unread|Seen|Presence|Typing|Revoke|Edit|DB)/.test(n))
          .slice(0, 400)
      : [];
    const tryReq = (n) => {
      try {
        const m = req(n);
        return m ? Object.keys(m).slice(0, 60) : null;
      } catch (e) {
        return `ERR ${String(e).slice(0, 80)}`;
      }
    };
    const names = [
      "WAWebCollections", "WAWebSendMsgChatAction", "WAWebSendTextMsgChatAction", "WAWebChatStateBridge", "WAWebCmd",
      "WAWebGroupCreateJob", "WAWebGroupModifyInfoJob", "WAWebSendReactionMsgAction", "WAWebChatLoadMessages",
      "WAWebUserPrefsMeUser", "WAWebMsgKey", "WAWebWidFactory", "WAWebFindChatAction", "WAWebChatSeenBridge",
      "WAWebConnModel", "WAWebSocketModel", "WAWebUpdateUnreadChatAction", "WAWebMarkUnreadChatAction",
      "WAWebRevokeMsgAction", "WAWebDeleteChatAction", "WAWebCreateGroupAction", "WAWebGroupQueryJob",
    ];
    r.exports = Object.fromEntries(names.map((n) => [n, tryReq(n)]));
    let C = null;
    try {
      C = req("WAWebCollections");
    } catch {}
    if (C) {
      const Msg = C.Msg;
      const Chat = C.Chat;
      r.msgCount = Msg?.getModelsArray?.().length ?? Msg?.models?.length ?? null;
      r.chatCount = Chat?.getModelsArray?.().length ?? Chat?.models?.length ?? null;
      r.msgHasOn = typeof Msg?.on;
      const chats = Chat?.getModelsArray?.() ?? Chat?.models ?? [];
      const msgs = Msg?.getModelsArray?.() ?? Msg?.models ?? [];
      const textMsg = msgs.find((m) => m.type === "chat") ?? msgs[0];
      r.msgShape = textMsg ? shape(textMsg) : null;
      r.msgIdShape = textMsg?.id ? shape(textMsg.id) : null;
      r.msgTypes = [...new Set(msgs.map((m) => m.type))].slice(0, 40);
      const person = chats.find((c) => !c.isGroup && c.id?.server === "c.us") ?? chats.find((c) => !c.isGroup);
      const group = chats.find((c) => c.isGroup);
      r.chatShape = person ? shape(person) : null;
      r.chatIdShape = person?.id ? shape(person.id) : null;
      r.groupMetadataShape = group?.groupMetadata ? shape(group.groupMetadata) : null;
      const parts = group?.groupMetadata?.participants;
      r.participantsShape = parts ? shape(parts) : null;
      r.participantShape = parts?.getModelsArray?.()[0] ? shape(parts.getModelsArray()[0]) : null;
      r.unreadCounts = chats.reduce((a, c) => ((a[String(c.unreadCount)] = (a[String(c.unreadCount)] ?? 0) + 1), a), {});
      r.archivedCount = chats.filter((c) => c.archive === true).length;
      r.msgsPerChatShape = person?.msgs ? shape(person.msgs) : null;
      r.contactShape = C.Contact?.getModelsArray?.()[0] ? shape(C.Contact.getModelsArray()[0]) : null;
    }
    try {
      const meMod = req("WAWebUserPrefsMeUser");
      const me = meMod.getMaybeMePnUser?.() ?? meMod.getMaybeMeUser?.();
      r.meShape = me ? shape(me) : null;
      r.meLid = typeof meMod.getMaybeMeLidUser;
    } catch (e) {
      r.meError = String(e).slice(0, 80);
    }
    r.waVersion = window.Debug?.VERSION ?? null;
    return r;
  });
} catch (e) {
  out.error = String(e);
}
mkdirSync(path.join(root, "e2e", "out"), { recursive: true });
writeFileSync(path.join(root, "e2e", "out", "probe-internals.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2).slice(0, 6000));
await app.close();
