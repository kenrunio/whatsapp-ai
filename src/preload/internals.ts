// Background reading: the ONLY file that touches WhatsApp Web's internal data (as dom.ts is the only
// one that knows its page structure). internalsScript() is injected into WhatsApp Web's own page world
// by the main process (webContents.executeJavaScript), which then calls window["__waai_" + nonce].call(op,
// ...args). New messages, edits and deletions are posted to the window as {__waaiEvt: nonce, event};
// the preload relays them to the main process.
//
// It reads through a READING MAP (src/shared/bg.ts): where each field is, as a path of property names.
// The code here never changes with a WhatsApp update; a new map does (self-healing). It never sends
// read receipts, never marks anything read and never opens a chat. The only actions: sending a text
// (never one with { or }), reacting, the typing indicator, marking unread, creating a group, setting a
// group's description and deleting one of his own messages — used by the assistant, the summary and
// self-healing, which check the target first. e2e/fixture/fake-wa.js mirrors what this relies on.
// Design: docs/superpowers/specs/2026-12-21-background-reading-design.md.

import { KINDS, ReadingMap } from "../shared/bg";

export function internalsScript(nonce: string, map: ReadingMap): string {
  return `(() => {
  const NONCE = ${JSON.stringify(nonce)};
  const NAME = "__waai_" + NONCE;
  if (window[NAME]) { window[NAME].setMap(${JSON.stringify(map)}); return; }
  const KINDS = ${JSON.stringify(KINDS)};
  const REQUIRED_MSG = ["id", "chatId", "fromMe", "t", "type"];
  const REQUIRED_CHAT = ["id", "server", "name", "unread", "t", "msgs"];
  let map = ${JSON.stringify(map)};

  const req = (n) => window.require(n);
  const tryReq = (n) => { try { return req(n); } catch { return null; } };
  const get = (o, path) => { let v = o; for (const k of path || []) { if (v === null || v === undefined) return undefined; v = v[k]; } return v; };
  const str = (v) => (typeof v === "string" ? v : "");
  const num = (v) => (typeof v === "number" && isFinite(v) ? v : Number(v) || 0);
  const wid = (v) => {
    if (typeof v === "string") return v;
    if (!v || typeof v !== "object") return "";
    if (typeof v._serialized === "string") return v._serialized;
    if (typeof v.user === "string" && typeof v.server === "string") return v.user + "@" + v.server;
    try { const s = String(v); return s === "[object Object]" ? "" : s; } catch { return ""; }
  };
  const models = (col) => { try { return col?.getModelsArray?.() ?? col?._models ?? col?.models ?? []; } catch { return []; } };
  const collection = (where) => { const m = tryReq(where[0]); return m ? m[where[1]] : null; };
  const msgsCol = () => collection(map.where.msgs);
  const chatsCol = () => collection(map.where.chats);
  const version = () => String(window.Debug?.VERSION ?? "");
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  /** olderFromPhone: per chat, the messages it had and how far back (so letGo leaves exactly those) */
  const phoneState = new Map();

  const me = () => {
    const m = tryReq("WAWebUserPrefsMeUser");
    return { pn: wid(m?.getMaybeMePnUser?.()), lid: wid(m?.getMaybeMeLidUser?.()) };
  };
  const contactName = (id) => {
    try {
      const c = tryReq("WAWebCollections")?.Contact?.get?.(id);
      return str(c?.name) || str(c?.pushname) || str(c?.verifiedName) || "";
    } catch { return ""; }
  };

  function toMsg(m, mp = map) {
    const g = (f) => get(m, mp.msg[f]);
    const type = str(g("type"));
    const fromMe = !!g("fromMe");
    const chatId = wid(g("chatId"));
    const sender = fromMe ? me().pn : wid(g("author")) || wid(g("from")) || chatId;
    const text = type === "chat" ? str(g("body")) : str(g("caption")) || str(g("filename"));
    return {
      id: wid(g("id")),
      chatId,
      fromMe,
      sender,
      senderName: fromMe ? "" : str(g("senderName")) || contactName(sender),
      t: num(g("t")) * 1000,
      kind: KINDS[type] || "other",
      text,
      quotedId: str(g("quotedId")),
      forwarded: !!g("forwarded"),
      mentions: (Array.isArray(g("mentions")) ? g("mentions") : []).map(wid).filter(Boolean),
      edited: !!g("edited"),
      viewOnce: !!g("viewOnce"),
      ...(fromMe ? { ack: num(get(m, mp.msg.ack || ["ack"])) } : {}),
    };
  }

  function toChat(c, mp = map) {
    const g = (f) => get(c, mp.chat[f]);
    const id = wid(g("id"));
    const server = str(g("server")) || id.split("@")[1] || "";
    const mute = num(g("muteExpiration"));
    return {
      id,
      name: str(g("name")) || contactName(id) || id.split("@")[0],
      isGroup: server === "g.us",
      unread: num(g("unread")),
      archived: !!g("archived"),
      muted: mute < 0 || mute * 1000 > Date.now(),
      pinned: !!g("pinned"),
      ephemeral: num(g("ephemeral")) > 0,
      t: num(g("t")) * 1000,
      phone: server === "c.us" ? id.split("@")[0] : "",
    };
  }

  const findChat = (id, mp = map) => {
    const col = collection(mp.where.chats);
    try { const c = col?.get?.(id); if (c) return c; } catch {}
    return models(col).find((c) => wid(get(c, mp.chat.id)) === id) || null;
  };
  const chatOrThrow = (id) => { const c = findChat(id); if (!c) throw new Error("No such chat."); return c; };
  // actions never follow the reading map (self-healing may change it): WhatsApp's own chat
  // collection, looked up by id, and the chat's own id
  const actionChat = (id) => {
    let c = null;
    try { c = tryReq("WAWebCollections")?.Chat?.get?.(id) ?? null; } catch {}
    if (!c || wid(c.id) !== id) throw new Error("No such chat.");
    return c;
  };
  const chatMsgs = (c, mp = map) => models(get(c, mp.chat.msgs)).slice().sort((a, b) => num(get(a, mp.msg.t)) - num(get(b, mp.msg.t)));
  const findMsg = (chatId, msgId) => {
    const c = findChat(chatId);
    const inChat = c ? chatMsgs(c).find((m) => wid(get(m, map.msg.id)) === msgId) : null;
    if (inChat) return inChat;
    try { return msgsCol()?.get?.(msgId) || null; } catch { return null; }
  };
  const groupMeta = (id) => {
    const col = tryReq("WAWebCollections")?.WAWebGroupMetadataCollection;
    try { return col?.get?.(id) || findChat(id)?.groupMetadata || null; } catch { return null; }
  };

  // ---- events: new messages, edits, deletions -----------------------------------------------------
  const post = (event) => window.postMessage({ __waaiEvt: NONCE, event }, "*");
  let subscribed = null;
  function subscribe() {
    const col = msgsCol();
    if (!col?.on || subscribed === col) return !!col?.on;
    subscribed = col;
    // "ephemeral": the chat has disappearing messages on right now (main keeps nothing of such a chat, also
    // when its chat list is older than the timer, or doesn't have the chat yet)
    const vanishing = (chatId) => { try { const c = findChat(chatId); return !!c && num(get(c, map.chat.ephemeral)) > 0; } catch { return false; } };
    col.on("add", (m) => { try { if (get(m, map.msg.isNew)) { const msg = toMsg(m); post({ kind: "msg", msg, ...(vanishing(msg.chatId) ? { ephemeral: true } : {}) }); } } catch {} });
    col.on("change:latestEditMsgKey", (m) => { try { post({ kind: "edit", msg: toMsg(m) }); } catch {} });
    col.on("change:type", (m) => {
      try { if (str(get(m, map.msg.type)) === "revoked") post({ kind: "revoke", chatId: wid(get(m, map.msg.chatId)), id: wid(get(m, map.msg.id)) }); } catch {}
    });
    return true;
  }
  const timer = setInterval(() => { try { subscribe(); } catch {} }, 2000);
  try { subscribe(); } catch {}

  // ---- health ---------------------------------------------------------------------------------------
  function health() {
    const problems = [];
    const actions = {};
    if (typeof window.require !== "function") return { ok: false, problems: ["require"], actions, version: version() };
    const chats = models(chatsCol());
    const all = models(msgsCol());
    if (!chatsCol() || !msgsCol()) problems.push("collections");
    const c = chats[0];
    if (c) for (const f of REQUIRED_CHAT) if (get(c, map.chat[f]) === undefined) problems.push("chat." + f);
    const pool = all.length ? all : chats.flatMap((x) => chatMsgs(x)).slice(0, 200);
    const text = pool.find((m) => get(m, map.msg.type) === "chat") || pool.find((m) => typeof get(m, map.msg.body) === "string" && get(m, map.msg.body));
    const m = text || pool[0];
    if (m) for (const f of REQUIRED_MSG) if (get(m, map.msg[f]) === undefined) problems.push("msg." + f);
    if (pool.length && !pool.some((x) => typeof get(x, map.msg.body) === "string" && get(x, map.msg.body))) problems.push("msg.body");
    if (!me().pn && !me().lid) problems.push("me");
    actions.sendText = typeof tryReq("WAWebSendTextMsgChatAction")?.sendTextMsgToChat === "function";
    actions.markUnread = typeof tryReq("WAWebCmd")?.Cmd?.markChatUnread === "function" || typeof tryReq("WAWebUpdateUnreadChatAction")?.markUnread === "function";
    actions.react = typeof tryReq("WAWebSendReactionMsgAction")?.sendReactionToMsg === "function";
    actions.typing = typeof tryReq("WAWebChatStateBridge")?.sendChatStateComposing === "function";
    actions.setDescription = typeof tryReq("WAWebGroupModifyInfoJob")?.setGroupDescription === "function";
    actions.createGroup = !!createGroupFn() || typeof newGroupLoadable()?.requireBundle === "function";
    actions.editText = typeof tryReq("WAWebSendMessageEditAction")?.sendMessageEdit === "function";
    actions.loadEarlier = typeof tryReq("WAWebChatLoadMessages")?.loadEarlierMsgs === "function";
    return { ok: problems.length === 0, problems: [...new Set(problems)], actions, version: version() };
  }

  function createGroupFn() {
    const job = tryReq("WAWebGroupCreateJob");
    if (typeof job?.createGroup === "function") return job.createGroup;
    let names = [];
    try { names = Object.keys(req("__debug").modulesMap); } catch {}
    for (const n of names.filter((x) => /group/i.test(x) && /creat/i.test(x) && x !== "WAWebCreateGroupAction")) {
      const m = tryReq(n);
      if (typeof m?.createGroup === "function") return m.createGroup;
    }
    return null;
  }
  // WhatsApp loads its group-creation code only with the New group flow (seen Dec 2026): load that
  // flow's code (nothing opens on screen), then look again
  const newGroupLoadable = () => tryReq("WAWebNewGroupFlowLoadable");
  async function loadCreateGroupFn() {
    let fn = createGroupFn();
    if (fn) return fn;
    const l = newGroupLoadable();
    if (typeof l?.requireBundle === "function") {
      try { await Promise.race([l.requireBundle(), sleep(20000)]); } catch {}
      fn = createGroupFn();
    }
    return fn;
  }

  // ---- self-healing: describe the marker message and its chat; check a map ------------------------
  function keysOf(o) {
    const out = new Set();
    for (let p = o; p && p !== Object.prototype && out.size < 600; p = Object.getPrototypeOf(p)) for (const k of Object.getOwnPropertyNames(p)) out.add(k);
    out.delete("constructor");
    return [...out];
  }
  const isWid = (v) => v && typeof v === "object" && (typeof v._serialized === "string" || (typeof v.user === "string" && typeof v.server === "string"));
  function sampleOf(v) {
    if (typeof v === "string") return v.length <= 120 ? v : v.slice(0, 120);
    if (typeof v === "number" || typeof v === "boolean") return v;
    if (isWid(v)) return wid(v);
    return undefined;
  }
  function shapeOf(o) {
    const out = {};
    for (const k of keysOf(o)) {
      let v;
      try { v = o[k]; } catch { continue; }
      if (typeof v === "function") continue;
      const t = v === null ? "null" : Array.isArray(v) ? "array" : isWid(v) ? "id" : typeof v;
      out[k] = sampleOf(v) === undefined ? { type: t } : { type: t, sample: sampleOf(v) };
      if (v && typeof v === "object" && !Array.isArray(v) && Object.keys(out).length < 900) {
        for (const k2 of keysOf(v).slice(0, 40)) {
          let v2;
          try { v2 = v[k2]; } catch { continue; }
          if (typeof v2 === "function" || (v2 && typeof v2 === "object" && !isWid(v2))) continue;
          const s2 = sampleOf(v2);
          out[k + "." + k2] = s2 === undefined ? { type: v2 === null ? "null" : typeof v2 } : { type: isWid(v2) ? "id" : typeof v2, sample: s2 };
        }
      }
    }
    return out;
  }
  function collectionsToSearch() {
    const found = [];
    let names = [];
    try { names = Object.keys(req("__debug").modulesMap).filter((n) => /collection/i.test(n)); } catch {}
    for (const n of [...new Set([map.where.msgs[0], map.where.chats[0], "WAWebCollections", ...names])]) {
      const m = tryReq(n);
      if (!m || typeof m !== "object") continue;
      for (const k of Object.keys(m)) {
        const v = m[k];
        if (v && typeof v.getModelsArray === "function") found.push({ where: [n, k], col: v });
      }
    }
    return found;
  }
  function discover(marker) {
    const cols = collectionsToSearch();
    let msg = null;
    let where = null;
    for (const { where: w, col } of cols) {
      for (const m of models(col)) {
        if (keysOf(m).some((k) => { try { return m[k] === marker; } catch { return false; } })) { msg = m; where = w; break; }
      }
      if (msg) break;
    }
    if (!msg) return { found: false, msg: {}, chat: {}, where: null, version: version() };
    let chat = null;
    let chatsWhere = null;
    for (const { where: w, col } of cols) {
      for (const c of models(col)) {
        for (const k of keysOf(c)) {
          let v;
          try { v = c[k]; } catch { continue; }
          if (v && typeof v.getModelsArray === "function" && models(v).includes(msg)) { chat = c; chatsWhere = w; break; }
        }
        if (chat) break;
      }
      if (chat) break;
    }
    return { found: true, msg: shapeOf(msg), chat: chat ? shapeOf(chat) : {}, where: chat ? { msgs: where, chats: chatsWhere } : null, version: version() };
  }
  function validate(mp, expected) {
    const mismatches = [];
    let checks = 0;
    const textOf = (m) => toMsg(m, mp).text;
    if (expected.marker) {
      checks++;
      const c = findChat(expected.marker.chatId, mp);
      const hit = c && chatMsgs(c, mp).find((m) => textOf(m) === expected.marker.text && toMsg(m, mp).fromMe);
      if (!hit) mismatches.push("marker not read");
    }
    // known messages: each must be found by its id and read the same (text, his or not); one the page
    // no longer holds (its chat not loaded) is left out, but most must be there
    let known = 0;
    let missing = 0;
    for (const e of expected.msgs || []) {
      const c = findChat(e.chatId, mp);
      if (!c) continue;
      known++;
      const list = chatMsgs(c, mp);
      const m = e.id ? list.find((x) => toMsg(x, mp).id === e.id) : list.find((x) => textOf(x) === e.text);
      if (!m) {
        missing++;
        continue;
      }
      checks++;
      const r = toMsg(m, mp);
      if (r.text !== e.text || (typeof e.fromMe === "boolean" && r.fromMe !== e.fromMe)) mismatches.push("message " + (e.id || e.text.slice(0, 20)));
    }
    if (known && missing > known * 0.1) mismatches.push(missing + " of " + known + " known messages not found by their id");
    for (const e of expected.chats || []) {
      const c = findChat(e.id, mp);
      checks++;
      if (!c || toChat(c, mp).name !== e.name) mismatches.push("chat " + e.id);
    }
    return { ok: checks > 0 && mismatches.length === 0, mismatches };
  }

  // ---- the operations -------------------------------------------------------------------------------
  const ops = {
    health,
    me,
    setMap: (m) => { map = m; subscribe(); return true; },
    chats: () => models(chatsCol()).map((c) => toChat(c)).filter((c) => c.id),
    participants: (chatId) => {
      const gm = groupMeta(chatId);
      return models(gm?.participants).map((p) => wid(p.id)).filter(Boolean);
    },
    messages: async (chatId, o = {}) => {
      const sinceMs = o.sinceMs || 0;
      const max = o.max || 300;
      const c = chatOrThrow(chatId);
      const after = () => chatMsgs(c).filter((m) => num(get(m, map.msg.t)) * 1000 > sinceMs);
      if (!o.loadEarlier) return after().slice(-max).map((m) => toMsg(m));
      const load = tryReq("WAWebChatLoadMessages")?.loadEarlierMsgs;
      const col = get(c, map.chat.msgs);
      const loadState = col?.msgLoadState;
      const noEarlierBefore = loadState?.noEarlierMsgs;
      const had = chatMsgs(c);
      // older than anything the chat held before: what this call brought in (not new arrivals)
      const cutoff = had.length ? num(get(had[0], map.msg.t)) : Math.floor(Date.now() / 1000);
      let failed = null;
      for (let i = 0; load && i < 400; i++) {
        const list = chatMsgs(c);
        const oldest = list.length ? num(get(list[0], map.msg.t)) * 1000 : Infinity;
        if (oldest <= sinceMs || after().length >= max || c.noEarlierMsgs === true || col?.msgLoadState?.noEarlierMsgs === true) break;
        const before = list.length;
        // the current WhatsApp (Dec 2026) takes { chat }; the chat itself fails there
        try { await load({ chat: c }); } catch (e) { if (i === 0) failed = e; break; }
        if (chatMsgs(c).length === before) break;
      }
      const out = after().slice(-max).map((m) => toMsg(m));
      // let the older messages go again, so reading the whole history doesn't fill WhatsApp's memory;
      // not while he has the chat open (they're on his screen). WhatsApp loads them again if he scrolls up.
      const keep = new Set(had);
      const release = () => {
        if (c.active === true) return;
        const now = get(c, map.chat.msgs);
        const extra = models(now).filter((m) => !keep.has(m) && num(get(m, map.msg.t)) < cutoff);
        if (!extra.length) return;
        try { now.remove(extra); } catch {}
        try { msgsCol()?.remove?.(extra); } catch {}
        try { if (now.msgLoadState) now.msgLoadState.noEarlierMsgs = noEarlierBefore; } catch {}
      };
      release();
      // WhatsApp may load some back on its own a few seconds later (seen on the real one): again then
      setTimeout(release, 5000);
      setTimeout(release, 15000);
      if (failed) throw new Error("Couldn't load the chat's older messages: " + String(failed?.message ?? failed).slice(0, 120));
      return out;
    },
    // older messages from his phone, as WhatsApp Web's own "get older messages from your phone" asks:
    // sendPeerDataOperationRequest(3, { chatId }); the phone answers in the background and they land where
    // loadEarlierMsgs finds them. Gives only what came: older than anything the chat had. Meanwhile WhatsApp's
    // memory keeps the chat's own messages and the oldest few (where the next load starts); letGo lets the rest go.
    olderFromPhone: async (chatId, o = {}) => {
      const c = chatOrThrow(chatId);
      const gate = tryReq("WAWebSyncGatingUtils");
      if (typeof gate?.isHistorySyncOnDemandEnabled === "function" && !gate.isHistorySyncOnDemandEnabled()) return { off: true, more: false, answered: false, msgs: [] };
      const req = tryReq("WAWebSendNonMessageDataRequest");
      if (typeof req?.sendPeerDataOperationRequest !== "function") throw new Error("WhatsApp doesn't offer getting older messages from the phone here.");
      // WhatsApp's own brake: after 10 requests the phone didn't answer within 2 hours, it sends none for 2 hours
      // (dropping them without a word). Respected: nothing is asked meanwhile, and the caller waits.
      const odu = tryReq("WAWebNonMessageDataRequestHistorySyncOnDemandUtils");
      const brake = odu?.historySyncOnDemandRequestsFailureRecord;
      const ab = (k, d) => { try { const v = tryReq("WAWebABProps")?.getABPropConfigValue(k); return typeof v === "number" && v > 0 ? v : d; } catch { return d; } };
      if (brake?.disableRequestSending) {
        const from = num(brake.firstFailureRequestTimeStampSec) * 1000 || Date.now();
        return { off: false, paused: true, until: from + ab("history_sync_on_demand_cooldown_sec", 7200) * 1000, more: true, answered: false, msgs: [] };
      }
      const load = tryReq("WAWebChatLoadMessages")?.loadEarlierMsgs;
      const col = get(c, map.chat.msgs);
      let st = phoneState.get(chatId);
      if (!st) {
        const had = chatMsgs(c);
        st = { had: new Set(had), cutoff: had.length ? num(get(had[0], map.msg.t)) : Math.floor(Date.now() / 1000), noEarlier: col?.msgLoadState?.noEarlierMsgs };
        phoneState.set(chatId, st);
      }
      const t = (m) => num(get(m, map.msg.t));
      const oldest = () => { const l = chatMsgs(c); return l.length ? t(l[0]) : Infinity; };
      // load what this PC holds, down to the oldest (the flag "no earlier" doesn't stop it: the phone may have sent more)
      const loadAll = async () => {
        for (let i = 0; load && i < 400; i++) {
          const n = models(get(c, map.chat.msgs)).length;
          try { await load({ chat: c }); } catch { return; }
          if (models(get(c, map.chat.msgs)).length === n) return;
        }
      };
      const trim = () => {
        if (c.active === true) return;
        const now = get(c, map.chat.msgs);
        const extra = chatMsgs(c).filter((m) => !st.had.has(m) && t(m) < st.cutoff);
        const drop = extra.slice(50);
        if (!drop.length) return;
        try { now.remove(drop); } catch {}
        try { msgsCol()?.remove?.(drop); } catch {}
      };
      await loadAll();
      const before = oldest();
      // asked only when WhatsApp's own "get older messages" link would ask (Dec 2026): 0 (more on the phone),
      // and 5 (more, no access) where WhatsApp offers it for that. 4 (an on-demand fetch done, the rest only on
      // the phone), 1 (nothing more), 2, 3, 6 and a missing value: WhatsApp doesn't ask, so neither does this.
      const kind = () => get(c, map.chat.moreOnPhone || ["endOfHistoryTransferType"]);
      const more = () => kind() === 0 || (kind() === 5 && !!gate?.isHistorySyncOnDemandCompleteCompanionEnabled?.());
      // one request a chat at a time, like WhatsApp
      const inFlight = () => { try { return [...(odu?.inFlightHistorySyncOnDemandRequests?.values?.() ?? [])].some((j) => wid(j) === wid(c.id)); } catch { return false; } };
      // a dry run (diagnosis): everything but asking the phone
      if (o.dry) return { off: false, dry: true, kind: kind(), more: more(), inFlight: inFlight(), loaded: chatMsgs(c).length, answered: false, msgs: [] };
      let answered = false;
      if (more() && !inFlight()) {
        await req.sendPeerDataOperationRequest(3, { chatId: c.id });
        // WhatsApp gives the phone 10 seconds (then counts a failure toward its brake): a little longer here
        const wait = o.waitMs || ab("history_sync_on_demand_timeout_ms", 10000) + 5000, step = o.stepMs || 2000;
        for (let waited = 0; waited < wait && !answered; waited += step) {
          await sleep(step);
          await loadAll();
          answered = oldest() < before;
        }
      }
      // everything older than what main keeps ("below", ms): also what the phone sent too late for an earlier
      // call, which this call's loadAll brought in before "before" was taken
      const floor = Math.max(before, num(o.below) > 0 ? num(o.below) / 1000 : 0);
      const msgs = chatMsgs(c).filter((m) => t(m) < floor).map((m) => toMsg(m));
      trim();
      return { off: false, more: more(), answered, msgs };
    },
    // Continue, pressed by him while WhatsApp's brake is on (Kenny, 21 December 2026): its count of unanswered
    // requests starts again, as it does by itself after the two hours, so the phone can be asked now.
    // Says whether the brake was on.
    phoneUnpause: () => {
      const rec = tryReq("WAWebNonMessageDataRequestHistorySyncOnDemandUtils")?.historySyncOnDemandRequestsFailureRecord;
      if (!rec?.disableRequestSending) return false;
      rec.disableRequestSending = false;
      for (const k of Object.keys(rec)) if (typeof rec[k] === "number") rec[k] = 0;
      return true;
    },
    letGo: (chatId) => {
      const st = phoneState.get(chatId);
      const c = findChat(chatId);
      phoneState.delete(chatId);
      if (!st || !c || c.active === true) return false;
      const now = get(c, map.chat.msgs);
      const extra = models(now).filter((m) => !st.had.has(m) && num(get(m, map.msg.t)) < st.cutoff);
      try { now.remove(extra); } catch {}
      try { msgsCol()?.remove?.(extra); } catch {}
      try { if (now.msgLoadState) now.msgLoadState.noEarlierMsgs = st.noEarlier; } catch {}
      return true;
    },
    sendText: async (chatId, text) => {
      if (/[{}]/.test(text)) throw new Error("Text with { or } is never sent.");
      const c = actionChat(chatId);
      const mod = tryReq("WAWebSendTextMsgChatAction");
      if (typeof mod?.sendTextMsgToChat !== "function") throw new Error("WhatsApp's send isn't available.");
      const known = new Set(chatMsgs(c).map((m) => wid(get(m, map.msg.id))));
      await mod.sendTextMsgToChat(c, text);
      for (let i = 0; i < 100; i++) {
        const fresh = chatMsgs(c).filter((m) => !known.has(wid(get(m, map.msg.id))) && get(m, map.msg.fromMe));
        const mine = fresh.filter((m) => toMsg(m).text === text);
        if (mine.length) return wid(get(mine[mine.length - 1], map.msg.id));
        // the text may not read (WhatsApp changed): the one new message of his is it
        if (i >= 40 && fresh.length === 1) return wid(get(fresh[0], map.msg.id));
        await sleep(50);
      }
      throw new Error("The message didn't show as sent.");
    },
    markUnread: async (chatId) => {
      const c = actionChat(chatId);
      const cmd = tryReq("WAWebCmd")?.Cmd;
      if (typeof cmd?.markChatUnread === "function") await cmd.markChatUnread(c, true);
      else await req("WAWebUpdateUnreadChatAction").markUnread(c, true);
      return true;
    },
    // opens a chat on screen (the AI search button → the assistant's group); never discovered by the AI
    // which chat is open on screen ("" for none): WhatsApp's own collection and the chat's own id, as for
    // actions. Main checks it before the on-screen send presses Send
    activeChat: async () => {
      let open = null;
      try { open = models(tryReq("WAWebCollections")?.Chat).find((x) => x.active === true) || null; } catch {}
      return open ? wid(open.id) : "";
    },
    openChat: async (chatId) => {
      const c = actionChat(chatId);
      const cmd = tryReq("WAWebCmd")?.Cmd;
      if (typeof cmd?.openChatBottom !== "function") throw new Error("WhatsApp can't open chats this way.");
      try {
        await cmd.openChatBottom({ chat: c });
      } catch {
        // older WhatsApp: the chat itself
        await cmd.openChatBottom(c);
      }
      return true;
    },
    react: async (chatId, msgId, emoji) => {
      const m = findMsg(chatId, msgId);
      if (!m) throw new Error("No such message.");
      await req("WAWebSendReactionMsgAction").sendReactionToMsg(m, emoji);
      return true;
    },
    typing: async (chatId, on) => {
      const c = actionChat(chatId);
      const b = req("WAWebChatStateBridge");
      const w = c.id;
      if (on) await b.sendChatStateComposing(w);
      else await b.sendChatStatePaused(w);
      return true;
    },
    createGroup: async (name) => {
      const fn = await loadCreateGroupFn();
      if (!fn) throw new Error("WhatsApp doesn't offer creating a group here.");
      const r = await fn({ title: name, ephemeralDuration: 0, restrict: false, announce: false, memberAddMode: true, membershipApprovalMode: false, parentGroupId: undefined }, []);
      const id = wid(r?.wid ?? r?.gid ?? r?.id ?? r);
      if (!id) throw new Error("The group wasn't created.");
      return id;
    },
    setDescription: async (chatId, text) => {
      if (/[{}]/.test(text)) throw new Error("Text with { or } is never sent.");
      const c = actionChat(chatId);
      const newId = await req("WAWebMsgKey").newId();
      const job = req("WAWebGroupModifyInfoJob");
      const prev = groupMeta(chatId)?.descId;
      // WhatsApp takes one object here (seen 21 Dec 2026; given four separate values it fails reading the
      // group's id, and no description was ever set); an older one took the four values
      if (job.setGroupDescription.length <= 1) await job.setGroupDescription({ desc: text, groupWid: c.id, newDescId: newId, prevDescId: prev });
      else await job.setGroupDescription(c.id, text, newId, prev);
      return true;
    },
    // his own message's new text (the assistant's "thinking" line becoming its answer)
    editText: async (chatId, msgId, text) => {
      if (/[{}]/.test(text)) throw new Error("Text with { or } is never sent.");
      actionChat(chatId);
      const m = findMsg(chatId, msgId);
      if (!m || !get(m, map.msg.fromMe)) throw new Error("Only his own message can be edited.");
      const mod = tryReq("WAWebSendMessageEditAction");
      if (typeof mod?.sendMessageEdit !== "function") throw new Error("WhatsApp's edit isn't available.");
      await mod.sendMessageEdit(m, text, { linkPreview: null, mentionedJidList: [], groupMentions: [] });
      return true;
    },
    revoke: async (chatId, msgId) => {
      const c = actionChat(chatId);
      const m = findMsg(chatId, msgId);
      if (!m || !get(m, map.msg.fromMe)) throw new Error("Only his own message can be deleted.");
      await req("WAWebCmd").Cmd.sendRevokeMsgs(c, { list: [m], type: "message" }, { clearMedia: true });
      return true;
    },
    discover,
    validate,
  };
  window[NAME] = {
    setMap: ops.setMap,
    call: async (op, ...args) => {
      if (!Object.prototype.hasOwnProperty.call(ops, op)) throw new Error("Unknown operation " + op);
      return ops[op](...args);
    },
    stop: () => clearInterval(timer),
  };
})();`;
}
