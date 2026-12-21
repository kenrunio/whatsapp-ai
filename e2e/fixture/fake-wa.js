// A stand-in for the parts of WhatsApp Web's internals that src/preload/internals.ts uses (the
// shapes found on the real WhatsApp by e2e/probe-internals.mjs, 21 Dec 2026). Used by the unit
// tests (jsdom) and by the e2e fixture page. Test hooks are on window.__fakeWa.
(() => {
  const ME = "972500000001@c.us";
  const ME_LID = "111111111111@lid";
  const wid = (s) => {
    const [user, server] = s.split("@");
    return { user, server, _serialized: s, toString: () => s };
  };
  class Collection {
    constructor() {
      this.list = [];
      this.handlers = {};
    }
    getModelsArray() {
      return this.list.slice();
    }
    get(id) {
      return this.list.find((m) => String(m.id) === id || m.id?._serialized === id);
    }
    on(ev, fn) {
      (this.handlers[ev] ??= []).push(fn);
    }
    trigger(ev, m) {
      for (const fn of this.handlers[ev] ?? []) fn(m);
    }
    add(m) {
      this.list.push(m);
      this.trigger("add", m);
    }
    remove(ms) {
      const gone = new Set(Array.isArray(ms) ? ms : [ms]);
      this.list = this.list.filter((m) => !gone.has(m));
    }
  }
  // the message's field names; renameField() changes one, as a WhatsApp update might
  const names = { body: "body", t: "t", type: "type" };
  const Msg = new Collection();
  const Chat = new Collection();
  const Contact = new Collection();
  const Groups = new Collection();
  let seq = 1000;
  const state = { sent: [], reactions: [], typing: [], unread: [], descriptions: [], revoked: [], created: [], opened: [], edited: [], sendBroken: false, editBroken: false };
  // WhatsApp's brake on asking the phone (WAWebNonMessageDataRequestHistorySyncOnDemandUtils)
  const onDemand = { historySyncOnDemandRequestsFailureRecord: { disableRequestSending: false, failureCount: 0 }, inFlightHistorySyncOnDemandRequests: new Map() };

  function makeMsg(chatId, o) {
    const id = o.id ?? `${o.fromMe ? "true" : "false"}_${chatId}_M${seq++}`;
    const m = {
      id: { fromMe: !!o.fromMe, remote: wid(chatId), id: id.split("_").pop(), _serialized: id, toString: () => id },
      from: wid(o.fromMe ? ME : o.author ?? chatId),
      to: wid(o.fromMe ? chatId : ME),
      author: chatId.endsWith("@g.us") ? wid(o.fromMe ? ME : o.author ?? "972500000009@c.us") : undefined,
      notifyName: o.fromMe ? "" : o.senderName ?? "",
      caption: o.caption,
      filename: o.filename,
      isForwarded: o.forwarded ?? undefined,
      isViewOnce: o.viewOnce ?? undefined,
      quotedStanzaID: o.quotedId,
      mentionedJidList: (o.mentions ?? []).map(wid),
      latestEditMsgKey: undefined,
      isNewMsg: o.isNewMsg,
      // 0 waiting, 1 sent, 2 delivered, 3 read, 4 played (as on the real one)
      ack: o.ack ?? (o.fromMe ? 1 : 0),
    };
    m[names.body] = o.body ?? "";
    m[names.t] = o.t ?? Math.floor(Date.now() / 1000);
    m[names.type] = o.type ?? "chat";
    return m;
  }

  function makeChat(id, o) {
    const c = {
      id: wid(id),
      formattedTitle: o.name,
      name: o.name,
      unreadCount: o.unread ?? 0,
      archive: !!o.archived,
      muteExpiration: o.muted ? -1 : 0,
      pin: o.pinned ? 1 : undefined,
      ephemeralDuration: o.ephemeral ? 86400 : 0,
      t: o.t ?? Math.floor(Date.now() / 1000),
      msgs: new Collection(),
      earlier: [],
      // older messages only the phone has: asked for with sendPeerDataOperationRequest (about 50 a time)
      onPhone: [],
      // as on the real one: 0 = the phone has more, 1 = it has nothing older
      endOfHistoryTransferType: 1,
    };
    c.msgs.msgLoadState = { noEarlierMsgs: false };
    Chat.list.push(c);
    if (id.endsWith("@g.us")) Groups.list.push({ id: wid(id), descId: "D0", participants: (() => {
      const p = new Collection();
      for (const x of o.participants ?? [ME]) p.list.push({ id: wid(x) });
      return p;
    })() });
    return c;
  }

  function addMsg(chatId, o) {
    const c = Chat.get(chatId);
    const m = makeMsg(chatId, o);
    c.msgs.list.push(m);
    c.t = m[names.t];
    Msg.add(m);
    return m;
  }

  const modules = {
    WAWebCollections: { Msg, Chat, Contact, WAWebGroupMetadataCollection: Groups },
    WAWebUserPrefsMeUser: { getMaybeMePnUser: () => wid(ME), getMaybeMeLidUser: () => wid(ME_LID) },
    WAWebChatLoadMessages: {
      // the current WhatsApp (Dec 2026) takes { chat }; given the chat itself it fails like this
      loadEarlierMsgs: async (o) => {
        const chat = o && o.chat;
        if (!chat) throw new TypeError("Cannot read properties of undefined (reading 'pendingInitialLoading')");
        if (state.loadBroken) throw new Error("load broken");
        const more = chat.earlier.splice(-50);
        chat.msgs.list.unshift(...more);
        Msg.list.unshift(...more);
        if (!chat.earlier.length) chat.msgs.msgLoadState.noEarlierMsgs = true;
        return more;
      },
    },
    // the phone's older messages (the real one, Dec 2026: sendPeerDataOperationRequest(3, { chatId }); the
    // phone answers in the background, the messages land where loadEarlierMsgs finds them)
    WAWebSendNonMessageDataRequest: {
      sendPeerDataOperationRequest: async (type, o) => {
        const chat = o && o.chatId && Chat.get(o.chatId._serialized ?? o.chatId);
        if (type !== 3 || !chat) throw new Error("bad request");
        // WhatsApp's brake: sends nothing, says nothing
        if (onDemand.historySyncOnDemandRequestsFailureRecord.disableRequestSending) return null;
        state.phoneRequests = (state.phoneRequests ?? 0) + 1;
        if (state.phoneOffline) return;
        setTimeout(() => {
          chat.earlier.unshift(...chat.onPhone.splice(-50));
          // like WhatsApp: 0 while the phone has more it can send; then 4 (the rest only on the phone) or 1
          chat.endOfHistoryTransferType = chat.onPhone.length ? 0 : state.phoneRestOnPhone ? 4 : 1;
        }, state.phoneDelay ?? 30);
      },
    },
    WAWebSyncGatingUtils: { isHistorySyncOnDemandEnabled: () => !state.phoneOff, isHistorySyncOnDemandCompleteCompanionEnabled: () => false },
    WAWebNonMessageDataRequestHistorySyncOnDemandUtils: onDemand,
    // the real one (Dec 2026): sendMessageEdit(msg, text, options) — options read as below
    WAWebSendMessageEditAction: {
      sendMessageEdit: async (msg, text, opts) => {
        if (state.editBroken) throw new Error("edit broken");
        if (!opts || !Array.isArray(opts.mentionedJidList)) throw new TypeError("Cannot read properties of undefined (reading 'length')");
        msg[names.body] = text;
        msg.latestEditMsgKey = { id: `E${seq++}` };
        state.edited.push({ id: msg.id._serialized, text });
        Msg.trigger("change:latestEditMsgKey", msg);
        return true;
      },
    },
    WAWebSendTextMsgChatAction: {
      sendTextMsgToChat: async (chat, text) => {
        if (state.sendBroken) throw new Error("send broken");
        state.sent.push({ chatId: chat.id._serialized, text });
        const m = addMsg(chat.id._serialized, { fromMe: true, body: text, isNewMsg: true });
        return m;
      },
    },
    WAWebCmd: {
      Cmd: {
        // the current WhatsApp takes { chat }; older ones the chat itself
        openChatBottom: async (o) => {
          const chat = o && o.chat ? o.chat : o;
          state.opened.push(chat.id._serialized);
          for (const x of Chat.list) x.active = x === chat;
          if (typeof window !== "undefined" && window.__openChat) window.__openChat(chat.name ?? chat.formattedTitle);
          return true;
        },
        markChatUnread: async (chat, on) => {
          if (on) {
            chat.unreadCount = chat.unreadCount > 0 ? chat.unreadCount : -1;
            state.unread.push(chat.id._serialized);
          }
        },
        sendRevokeMsgs: async (chat, o) => {
          for (const m of o.list) {
            m[names.type] = "revoked";
            state.revoked.push(m.id._serialized);
            Msg.trigger("change:type", m);
          }
        },
      },
    },
    WAWebSendReactionMsgAction: { sendReactionToMsg: async (msg, emoji) => state.reactions.push({ id: msg.id._serialized, emoji }) },
    WAWebChatStateBridge: {
      sendChatStateComposing: async (w) => state.typing.push({ chatId: w._serialized, on: true }),
      sendChatStatePaused: async (w) => state.typing.push({ chatId: w._serialized, on: false }),
    },
    // as on the real one (Dec 2026): one object { desc, groupWid, newDescId, prevDescId }; given anything else it
    // fails reading the group's id, as the real one does ("reading 'toJid'")
    WAWebGroupModifyInfoJob: { setGroupDescription: async (e) => state.descriptions.push({ chatId: e.groupWid._serialized, text: e.desc, ...(e.newDescId ? {} : { noId: true }) }) },
    // as on the real one (Dec 2026): the group-creation code isn't loaded until the New group flow's bundle is
    WAWebNewGroupFlowLoadable: {
      requireBundle: async () => {
        state.bundles = (state.bundles ?? 0) + 1;
        if (!modules.WAWebGroupCreateJob) {
          modules.WAWebGroupCreateJob = groupCreateJob;
          modules.__debug.modulesMap.WAWebGroupCreateJob = { exports: groupCreateJob };
        }
      },
    },
    WAWebMsgKey: { newId: async () => `NEW${seq++}` },
  };
  const groupCreateJob = {
    GroupAlreadyExistsError: class extends Error {},
    createGroup: async (o, participants) => {
      if (!Array.isArray(participants)) throw new TypeError("participants");
      const id = `1203630${seq++}@g.us`;
      makeChat(id, { name: o.title, participants: [ME_LID] });
      state.created.push({ id, name: o.title });
      return { wid: wid(id) };
    },
  };
  modules.__debug = { modulesMap: Object.fromEntries(Object.keys(modules).map((n) => [n, { exports: modules[n] }])) };
  window.require = (n) => {
    if (!(n in modules)) throw new Error(`Requiring unknown module "${n}"`);
    return modules[n];
  };

  window.__fakeWa = {
    ME,
    ME_LID,
    state,
    onDemand,
    Msg,
    Chat,
    makeChat,
    addMsg,
    /** an incoming message, as WhatsApp delivers it */
    incoming: (chatId, body, o = {}) => addMsg(chatId, { ...o, body, isNewMsg: true }),
    /** older messages only the phone has */
    onPhone: (chatId, list, type = 0) => {
      const c = Chat.get(chatId);
      c.onPhone.push(...list.map((o) => makeMsg(chatId, o)));
      c.endOfHistoryTransferType = type;
    },
    /** older messages only loadEarlierMsgs brings */
    earlier: (chatId, list) => {
      const c = Chat.get(chatId);
      c.earlier.push(...list.map((o) => makeMsg(chatId, o)));
    },
    edit: (m, body) => {
      m[names.body] = body;
      m.latestEditMsgKey = { id: "E" + seq++ };
      Msg.trigger("change:latestEditMsgKey", m);
    },
    /** the sender deletes it for everyone */
    revoke: (m) => {
      m[names.type] = "revoked";
      Msg.trigger("change:type", m);
    },
    renameField: (from, to) => {
      for (const m of Msg.list.concat(...Chat.list.map((c) => c.msgs.list.concat(c.earlier)))) {
        if (from in m) {
          m[to] = m[from];
          delete m[from];
        }
      }
      names[Object.keys(names).find((k) => names[k] === from)] = to;
    },
    // a WhatsApp update that takes the send function away (WhatsApp Edith then sends on screen)
    breakSend: () => {
      state.sendBroken = true;
      modules.WAWebSendTextMsgChatAction.saved ??= modules.WAWebSendTextMsgChatAction.sendTextMsgToChat;
      modules.WAWebSendTextMsgChatAction.sendTextMsgToChat = undefined;
    },
    fixSend: () => {
      state.sendBroken = false;
      const m = modules.WAWebSendTextMsgChatAction;
      if (m.saved) m.sendTextMsgToChat = m.saved;
    },
    addMember: (chatId, id) => Groups.get(chatId).participants.list.push({ id: wid(id) }),
    removeMember: (chatId, id) => {
      const p = Groups.get(chatId).participants;
      p.list = p.list.filter((x) => x.id._serialized !== id);
    },
  };
})();
