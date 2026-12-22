// @vitest-environment jsdom
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { openMenuItems, logOutItem, showAsReceived, undoReceived, chatContext, chatName, chatRowAt, composer, composerText, dateOf, dayFirst, conversationContext, focusElsewhere, headerSlot, insertAtEnd, isGroupChat, newestRow, rowInfos, isMessageField, isPinnedChat, messageFields, messages, messageTimes, olderMessagesNotice, parsePrePlain, rowName, sendButton, sendButtonAt } from "../src/preload/dom";

const PAGE = `
<div id="main">
  <header><div><span dir="auto" title="Dan Amir">Dan Amir</span></div>
    <div id="icons"><div id="video-wrap"><button aria-label="Video call"><span data-icon="video-call"></span></button></div><div><button aria-label="Voice call"></button></div><div><button aria-label="Search"></button></div></div></header>
  <div role="application">
    <div data-id="false_972501234567@c.us_A1"><div class="message-in">
      <div class="copyable-text" data-pre-plain-text="[09:58, 23/10/2026] Dan Amir: ">
        <div><span class="selectable-text copyable-text"><span>שלום אלכס <img alt="👋" data-plain-text="👋">, מה שלומך?</span></span></div>
      </div>
    </div></div>
    <div data-id="true_972501234567@c.us_A2"><div class="message-out">
      <div class="copyable-text" data-pre-plain-text="[10:01, 23/10/2026] Alex Stone: ">
        <div><span class="selectable-text copyable-text"><span>All good, thanks</span></span></div>
      </div>
    </div></div>
    <div data-id="false_972501234567@c.us_A3"><div class="message-in"><img src="photo.jpg"></div></div>
  </div>
  <footer><div contenteditable="true" data-lexical-editor="true"><p><span>Hi {his first name}</span></p><p><br></p><p><span>line 3</span></p></div></footer>
</div>`;

describe("reading WhatsApp's page", () => {
  it("parses the sender line", () => {
    expect(parsePrePlain("[09:58, 23/10/2026] Dan Amir: ")).toEqual({ time: "09:58, 23/10/2026", from: "Dan Amir" });
    expect(parsePrePlain("nothing")).toEqual({ time: "", from: "" });
  });

  it("reads the chat, messages (emoji included) and the message box", () => {
    document.body.innerHTML = PAGE;
    expect(chatName()).toBe("Dan Amir");
    const slot = headerSlot()!;
    expect((slot.before as HTMLElement).id).toBe("video-wrap");
    const ms = messages();
    expect(ms.map((m) => [m.me, m.from, m.text])).toEqual([
      [false, "Dan Amir", "שלום אלכס 👋, מה שלומך?"],
      [true, "Alex Stone", "All good, thanks"],
    ]);
    expect(chatContext()).toMatchObject({ chat: "Dan Amir", isGroup: false, messages: [{ time: "09:58, 23/10/2026" }, { me: true }] });
    expect(isGroupChat()).toBe(false);
    document.querySelector('[aria-label="Video call"]')!.setAttribute("aria-label", "Group video call");
    expect(isGroupChat()).toBe(true);
    expect(composerText(document.querySelector<HTMLElement>("[contenteditable]")!)).toBe("Hi {his first name}\n\nline 3");
  });

  it("still reads the chat after WhatsApp renames things (no #main, no data-pre-plain-text, no selectable-text)", () => {
    document.body.innerHTML = `
<div id="side"><div contenteditable="true" role="textbox"><p>search</p></div></div>
<div class="pane">
  <header><div><span dir="auto" title="Dan Amir">Dan Amir</span></div><div><button aria-label="Video call"><span data-icon="video-call"></span></button></div></header>
  <div role="application">
    <div data-id="false_972501234567@c.us_B1"><div class="message-in"><div><span dir="rtl">שלום אלכס</span></div></div></div>
    <div data-id="true_972501234567@c.us_B2"><div class="message-out"><div><span dir="ltr">Hi Dan</span></div></div></div>
  </div>
  <footer><div contenteditable="true" class="renamed"><p><span>Hi {his first name}</span></p></div></footer>
</div>`;
    expect(chatName()).toBe("Dan Amir");
    expect(headerSlot()).not.toBeNull();
    expect(messages().map((m) => [m.me, m.text])).toEqual([
      [false, "שלום אלכס"],
      [true, "Hi Dan"],
    ]);
    expect(composer()?.className).toBe("renamed");
  });

  it("doesn't fall back for one message: a photo in a normal chat stays without text", () => {
    document.body.innerHTML = PAGE;
    document.querySelector('[data-id$="_A3"] .message-in')!.insertAdjacentHTML("afterbegin", `<span dir="auto">Dan Amir</span>`);
    expect(messages().map((m) => m.text)).toEqual(["שלום אלכס 👋, מה שלומך?", "All good, thanks"]);
  });

  it("reads a reply's own text, not the message it quotes", () => {
    const reply = (quote: string, own: string) => `
<div id="main"><header><div><span dir="auto" title="Group">Group</span></div></header><div role="application">
  <div data-id="false_120363025246125244@g.us_Q1"><div class="message-in">
    <div class="copyable-text" data-pre-plain-text="[16:49, 01/11/2026] Dan Amir: ">
      ${quote}
      ${own}
    </div>
  </div></div>
</div></div>`;
    const own = `<div><span class="selectable-text copyable-text"><span>כמה זה עולה?</span></span></div>`;
    // the quote as WhatsApp marks it, and as a plain clickable box whose text looks like any message's
    document.body.innerHTML = reply(`<div role="button" aria-label="Quoted message"><span dir="auto">Yael</span><span dir="rtl" class="quoted-mention">המחיר המשוער</span></div>`, own);
    expect(messages().map((m) => m.text)).toEqual(["כמה זה עולה?"]);
    document.body.innerHTML = reply(`<div role="button"><div><span dir="auto">Yael</span></div><div><span class="selectable-text copyable-text"><span>המחיר המשוער</span></span></div></div>`, own);
    expect(messages().map((m) => m.text)).toEqual(["כמה זה עולה?"]);
    // a reply with no text of its own (a sticker) has none to translate
    document.body.innerHTML = reply(`<div role="button"><span class="selectable-text copyable-text"><span>המחיר המשוער</span></span></div>`, "<img alt='sticker'>");
    expect(messages()).toEqual([]);
  });

  it("finds a message box that has lost its footer, but not the search box", () => {
    document.body.innerHTML = PAGE;
    const box = document.querySelector("#main footer [contenteditable]")!;
    document.querySelector("#main footer")!.replaceWith(box);
    box.setAttribute("role", "textbox");
    expect(composer()).toBe(box);
    box.remove();
    document.body.insertAdjacentHTML("afterbegin", `<div id="side"><div contenteditable="true" role="textbox"></div></div>`);
    expect(composer()).toBeNull();
  });

  it("reads the chat list: names, and which chats are pinned (as the real WhatsApp marks them)", () => {
    document.body.innerHTML = `
<div id="side"><div id="pane-side" aria-label="Chat list">
  <div role="row"><div><span dir="auto" title="Board">Board</span></div><div><span title="Dan: hi">Dan: hi</span><svg><title>ic-push-pin</title></svg></div></div>
  <div role="row"><div><span dir="auto" title="Acme IR">Acme IR</span></div><div><span title="Board">Board</span><svg><title>ic-notifications-off</title></svg></div></div>
  <div role="row"><div><span dir="auto" title="Yael">Yael</span></div><div><span data-icon="pinned2"></span></div></div>
</div></div>`;
    expect(isPinnedChat("Board")).toBe(true);
    expect(isPinnedChat("acme ir")).toBe(false); // its last message is called "Board": names come from each row's first span
    expect(isPinnedChat("Yael")).toBe(true); // older WhatsApp: data-icon="pinned…"
    expect(isPinnedChat("Someone scrolled away")).toBeNull();
    const row = chatRowAt(document.querySelector('[title="Dan: hi"]'))!;
    expect(rowName(row)).toBe("Board");
    expect(chatRowAt(document.body)).toBeNull();
  });

  it("knows WhatsApp's send button by its label, its icon, or its place after the message box", () => {
    const footer = (send: string) => {
      document.body.innerHTML = `
<div id="side"><div contenteditable="true" role="textbox" id="search"></div></div>
<div id="main"><header></header><footer>
  <button id="emoji"><span data-icon="wds-ic-emoji"></span></button>
  <div contenteditable="true" role="textbox"><p>hi</p></div>${send}
</footer></div>`;
      return document.getElementById("send");
    };
    for (const html of [
      `<button id="send" aria-label="Send"><span></span></button>`,
      `<div id="send" role="button"><span data-icon="send"></span></div>`,
      `<button id="send"><svg><title>wds-ic-send-filled</title></svg></button>`,
      `<button id="send"><span></span></button>`, // nothing says "send": the button after the box
    ]) {
      const send = footer(html)!;
      expect(sendButtonAt(send.querySelector("span, svg") ?? send)).toBe(send);
      expect(sendButtonAt(document.getElementById("emoji"))).toBeNull();
      expect(sendButton()).toBe(send);
    }
    expect(sendButtonAt(document.querySelector("#main [contenteditable]"))).toBeNull();
    // the chat list's search box is no place a message is written
    expect(isMessageField(document.getElementById("search")!)).toBe(false);
    expect(messageFields()).toEqual([composer()]);
  });

  it("reads the messages' dates, day or month first as WhatsApp writes them", () => {
    expect(dayFirst(["09:58, 23/10/2026"], "en-US")).toBe(true); // 23 can only be a day
    expect(dayFirst(["9:58 AM, 10/23/2026"], "en-GB")).toBe(false);
    expect(dayFirst(["09:58, 03/04/2026"], "en-GB")).toBe(true); // can't tell: the computer's format
    expect(dayFirst(["09:58, 03/04/2026"], "en-US")).toBe(false);
    expect(dateOf("09:58, 23/10/2026", true)).toEqual(new Date(2026, 9, 23));
    expect(dateOf("9:58 AM, 10/23/2026", false)).toEqual(new Date(2026, 9, 23));
    expect(dateOf("09:58, 23.10.26", true)).toEqual(new Date(2026, 9, 23));
    expect(dateOf("09:58, 2026-10-23", true)).toEqual(new Date(2026, 9, 23));
    expect(dateOf("09:58", true)).toBeNull();
    expect(dateOf("09:58, 31/02/2026", true)).toBeNull();
  });

  it("finds WhatsApp's notice about older messages, but never a message that says it", () => {
    document.body.innerHTML = `
<div id="main"><header></header><div role="application">
  <div><div><span>Click here to get older messages from your phone.</span></div></div>
  <div data-id="false_1@c.us_A"><div class="message-in"><div class="copyable-text" data-pre-plain-text="[09:58, 23/10/2026] Dan: "><span class="selectable-text">see the older messages</span></div></div></div>
</div><footer><div contenteditable="true"></div></footer></div>`;
    expect(olderMessagesNotice()).toMatchObject({ el: { tagName: "SPAN" }, fetch: true }); // clicking it gets them
    expect(messageTimes()).toEqual(["09:58, 23/10/2026"]);
    document.querySelector("span")!.textContent = "Use WhatsApp on your phone to see older messages.";
    expect(olderMessagesNotice()?.fetch).toBe(false); // the end of what this computer has
    document.querySelector("span")!.remove();
    expect(olderMessagesNotice()).toBeNull();
  });
});

describe("typing into the message box", () => {
  // jsdom has no editing commands: insertText puts the text at the selection, as the browser does
  const stubInsertText = () =>
    (document.execCommand = ((cmd: string, _ui?: boolean, text?: string) => {
      if (cmd !== "insertText") return false;
      getSelection()!.getRangeAt(0).insertNode(document.createTextNode(text ?? ""));
      return true;
    }) as typeof document.execCommand);

  it("types at the end of the message box, and nowhere else", () => {
    document.body.innerHTML = `<div id="main"><header></header><footer><div contenteditable="true"><p>Hi</p></div></footer></div><div id="side"><input id="q"></div>`;
    stubInsertText();
    const box = composer()!;
    expect(insertAtEnd(box, " there")).toBe(true);
    expect(composerText(box)).toBe("Hi there");
    // something takes the focus away from the box: nothing is typed, anywhere
    const q = document.getElementById("q") as HTMLInputElement;
    box.addEventListener("focus", () => q.focus());
    q.focus();
    expect(insertAtEnd(box, "!")).toBe(false);
    expect(composerText(box)).toBe("Hi there");
    expect(q.value).toBe("");
  });
});

describe("what an AI conversation reads", () => {
  it("the newest message row, text or not, and whose it is", () => {
    document.body.innerHTML = PAGE;
    expect(newestRow()).toEqual({ id: "false_972501234567@c.us_A3", me: false });
    document.querySelector('[data-id$="_A3"]')!.remove();
    expect(newestRow()).toEqual({ id: "true_972501234567@c.us_A2", me: true });
    document.body.innerHTML = "";
    expect(newestRow()).toBeNull();
  });

  it("the chat with ids and dates, a photo as [photo], and only the days asked for", () => {
    document.body.innerHTML = PAGE;
    const all = conversationContext(null);
    expect(all.chat).toBe("Dan Amir");
    expect(all.messages).toEqual([
      { id: "false_972501234567@c.us_A1", from: "Dan Amir", me: false, time: "09:58, 23/10/2026", date: "2026-10-23", text: "שלום אלכס 👋, מה שלומך?" },
      { id: "true_972501234567@c.us_A2", from: "Alex Stone", me: true, time: "10:01, 23/10/2026", date: "2026-10-23", text: "All good, thanks" },
      { id: "false_972501234567@c.us_A3", from: "", me: false, time: "", text: "[photo]" },
    ]);
    // a cut-off after the 23rd drops the dated messages, keeps the one without a readable date
    expect(conversationContext(new Date(2026, 9, 24)).messages.map((m) => m.text)).toEqual(["[photo]"]);
    expect(conversationContext(new Date(2026, 9, 23)).messages).toHaveLength(3);
  });

  it("knows when the user is using another field or a menu (so it waits to type)", () => {
    document.body.innerHTML = `${PAGE}<div id="side"><input id="q"></div>`;
    (document.querySelector("footer [contenteditable]") as HTMLElement).focus();
    expect(focusElsewhere()).toBe(false);
    (document.getElementById("q") as HTMLInputElement).focus();
    expect(focusElsewhere()).toBe(true);
    (document.getElementById("q") as HTMLInputElement).blur();
    expect(focusElsewhere()).toBe(false);
    // a message drawn as a list is not an open menu (laid out, as in the browser: jsdom lays out nothing)
    const rects = Element.prototype.getClientRects;
    Element.prototype.getClientRects = function () {
      return [{}] as unknown as DOMRectList;
    };
    onTestFinished(() => void (Element.prototype.getClientRects = rects));
    document.querySelector('[data-id$="_A1"] .selectable-text')!.insertAdjacentHTML("beforeend", "<ul><li>one</li><li>two</li></ul>");
    expect(focusElsewhere()).toBe(false);
  });
});

describe("whose message, as today's WhatsApp marks it (no true_/false_ ids, no .message-in/out)", () => {
  const row = (id: string, inner: string) =>
    `<div data-id="${id}"><div><div class="copyable-text" data-pre-plain-text="[10:01, 27/11/2026] X: "><span class="selectable-text"><span>hi</span></span></div>${inner}</div></div>`;
  const page = (rows: string) => `<div id="main"><header><span dir="auto" title="SolarEdge">SolarEdge</span></header><div role="application">${rows}</div><footer><div contenteditable="true"><p><br></p></div></footer></div>`;

  it("mine: a delivery tick (sent, delivered, read, pending) or the outgoing bubble's tail", () => {
    document.body.innerHTML = page(
      row("3EB0AA11", '<svg><title>wds-ic-read</title></svg>') +
        row("3EB0AA12", '<span data-icon="msg-dblcheck"></span>') +
        row("3EB0AA13", '<svg><title>wds-ic-msg-time</title></svg>') +
        row("3EB0AA14", '<span data-icon="tail-out"><svg><title>tail-out</title></svg></span>') +
        row("3EB0AA15", '<svg><title>tail-in</title></svg>') +
        row("3EB0AA16", '<svg><title>wds-ic-call-video-received-filled</title></svg>') +
        row("3EB0AA17", ""),
    );
    expect(rowInfos().map((r) => r.me)).toEqual([true, true, true, true, false, false, false]);
    expect(messages().map((m) => m.me)).toEqual([true, true, true, true, false, false, false]);
  });
});

// ---- AI summary: the chat list, unread marks and the unread part --------------------------------------

import { rowNamed } from "../src/preload/dom";
import { chatListScroller, chatPhone, contactInfoOpen, contactInfoPhone, isChatOpen, rowLooksGroup, isSelfChatOpen, isSelfHeader, isSelfName, openRow, isSelfRow, menuItemLabel, messageYourselfEntry, newChatButton, listRows, markUnreadViaMenu, mentionsMe, repliesToMe, rowPreview, rowUnread, rowsAfter, unreadDivider, unreadFilterButton, allFilterButton } from "../src/preload/dom";

const listRow = (name: string, preview: string, time: string, extra = "") =>
  `<div role="listitem"><div tabindex="0"><div><span dir="auto" title="${name}">${name}</span><div>${time}</div></div><div><span title="${preview}">${preview}</span>${extra}</div></div></div>`;

const LIST = `
<div id="side">
  <div role="tablist"><button role="tab">All</button><button role="tab">Unread</button><button role="tab">Groups</button></div>
  <div id="pane-side" aria-label="Chat list">
    ${listRow("Board", "Dan: see you", "13:02", '<span aria-label="5 unread messages">5</span>')}
    ${listRow("Acme IR", "results out", "Yesterday", '<span aria-label="Marked as unread"></span>')}
    ${listRow("Yael", "ok", "12:40")}
    ${listRow("\u200eAlex Stone (You)", "WhatsApp summary · 13:00, Sun 20 Dec", "13:01")}
    ${listRow("You Tube fans", "hi", "11:00")}
  </div>
</div>`;

const named = (name: string) => listRows().find((r) => rowName(r).includes(name))!;

describe("AI summary: the chat list", () => {
  it("finds the rows, the list's scroller and the filters", () => {
    document.body.innerHTML = LIST;
    expect(listRows().map(rowName)).toEqual(["Board", "Acme IR", "Yael", "\u200eAlex Stone (You)", "You Tube fans"]);
    expect(chatListScroller()?.id).toBe("pane-side");
    expect(unreadFilterButton()?.textContent).toBe("Unread");
    // WhatsApp adds the number of unread chats to the chip
    document.querySelector('[role="tab"]:nth-child(2)')!.textContent = "Unread35";
    expect(unreadFilterButton()?.textContent).toBe("Unread35");
    expect(allFilterButton()?.textContent).toBe("All");
  });

  it("reads a row's unread count and the marked-unread dot", () => {
    document.body.innerHTML = LIST;
    expect(rowUnread(named("Board"))).toEqual({ unread: true, count: 5 });
    expect(rowUnread(named("Acme IR"))).toEqual({ unread: true, count: 0 });
    expect(rowUnread(named("Yael"))).toEqual({ unread: false, count: 0 });
  });

  it("isSelfRow only matches the (You) chat", () => {
    document.body.innerHTML = LIST;
    expect(listRows().filter(isSelfRow).map(rowName)).toEqual(["\u200eAlex Stone (You)"]);
  });

  it("isSelfRow ignores a chat whose last message says \"message yourself\"", () => {
    document.body.innerHTML = `<div id="pane-side" aria-label="Chat list">${listRow("Dan", "you can message yourself there", "12:00")}${listRow("Message yourself", "hi", "12:00")}</div>`;
    expect(listRows().filter(isSelfRow)).toEqual([]);
  });

  it("finds New chat and its Message yourself entry", () => {
    document.body.innerHTML = `<div id="side"><header><div role="button" aria-label="New chat"><span data-icon="new-chat-outline"></span></div></header></div>
      <div id="new"><div role="button" tabindex="0"><div><span>New group</span></div></div><div role="button" tabindex="0" id="me"><div><span dir="auto">Message yourself</span></div></div></div>`;
    expect(newChatButton()?.getAttribute("aria-label")).toBe("New chat");
    expect(messageYourselfEntry()?.id).toBe("me");
    expect(isSelfName("\u200eAlex Stone (You)")).toBe(true);
    expect(isSelfName("Message yourself")).toBe(false);
    // his own chat's top bar, opened from New chat
    expect(isSelfHeader("\u200eMessage yourself")).toBe(true);
    expect(isSelfHeader("Alex Stone (You)")).toBe(true);
    expect(isSelfHeader("Dan")).toBe(false);
  });

  it("opens a row by pressing on its name (WhatsApp listens below the row's cell)", () => {
    document.body.innerHTML = `<div id="pane-side" aria-label="Chat list">${listRow("Dan", "hi", "12:00")}</div>`;
    const got: string[] = [];
    document.querySelector("span[title]")!.addEventListener("mousedown", () => got.push("mousedown"));
    document.querySelector("span[title]")!.addEventListener("click", () => got.push("click"));
    openRow(listRows()[0]);
    expect(got).toEqual(["mousedown", "click"]);
  });

  it("knows his own chat is open by any line of its top bar", () => {
    const head = (lines: string[]) => (document.body.innerHTML = `<div id="main"><header>${lines.map((l) => `<span dir="auto" title="${l}">${l}</span>`).join("")}</header></div>`);
    head(["Alex Stone", "Alex Stone (You)", "Message yourself"]);
    expect(isSelfChatOpen()).toBe(true);
    head(["Message yourself"]);
    expect(isSelfChatOpen()).toBe(true);
    head(["Board", "Dan, Yael, You"]);
    expect(isSelfChatOpen()).toBe(false);
  });

  it("reads the number from an open contact info panel, not from the chat list or the chat", () => {
    const panel = `<div id="app"><div id="pane-side"><div role="row"><span title="+972 54-000-0000">+972 54-000-0000</span></div></div>
      <div id="main"><header><span dir="auto" title="Yael">Yael</span></header><span class="selectable-text">+972 50-999-9999</span></div>
      <section><div><h1>Contact info</h1></div><span class="selectable-text copyable-text" dir="auto">+1 (415) 555-0123</span></section></div>`;
    document.body.innerHTML = panel;
    const rect = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ height: 10, width: 10, top: 0, left: 0 } as DOMRect);
    try {
      expect(contactInfoOpen()).toBe(true);
      expect(contactInfoPhone()).toBe("14155550123");
      document.querySelector("section")!.remove();
      expect(contactInfoOpen()).toBe(false);
      expect(contactInfoPhone()).toBe("");
    } finally {
      rect.mockRestore();
    }
  });

  it("knows a chat is open by its top bar's first line, or its second for a community's group", () => {
    const head = (lines: string[]) => (document.body.innerHTML = `<div id="main"><header>${lines.map((l) => `<span dir="auto" title="${l}">${l}</span>`).join("")}</header></div>`);
    head(["Board", "Dan, Yael, You"]);
    expect(isChatOpen("Board")).toBe(true);
    expect(isChatOpen("Yael")).toBe(false);
    // a community's row opens its group: the group's name, then the community's
    head(["General :)", "Firefly 9739 2026", "Dan, You"]);
    expect(isChatOpen("Firefly 9739 2026")).toBe(true);
    expect(isChatOpen("Dan, You")).toBe(false);
  });

  it("takes a row that shows a sender before its preview for a group", () => {
    document.body.innerHTML = `<div id="pane-side" aria-label="Chat list">${listRow("Board", "see you", "12:00", "").replace('<span title="see you">', '<span>Dan:</span><span title="see you">')}${listRow("Yael", "ok: see you", "12:00")}</div>`;
    expect(listRows().map(rowLooksGroup)).toEqual([true, false]);
  });

  it("reads a row's last message and its time", () => {
    document.body.innerHTML = LIST;
    expect(rowPreview(named("Alex Stone"))).toEqual({ text: "WhatsApp summary · 13:00, Sun 20 Dec", time: "13:01" });
    expect(rowPreview(named("Acme IR")).time).toBe("Yesterday");
  });

  it("marks a row unread from its menu", async () => {
    document.body.innerHTML = LIST + '<span id="menus"></span>';
    const rects = HTMLElement.prototype.getClientRects;
    HTMLElement.prototype.getClientRects = function () {
      return [{}] as unknown as DOMRectList;
    };
    onTestFinished(() => void (HTMLElement.prototype.getClientRects = rects));
    let clicked = "";
    const menu = (items: string[]) => (e: Event) => {
      e.preventDefault();
      document.getElementById("menus")!.innerHTML = `<div role="application"><ul>${items.map((t) => `<li data-animate-dropdown-item="true"><svg><title>${t.toLowerCase()}</title></svg><div>${t}</div></li>`).join("")}</ul></div>`;
      document.querySelectorAll<HTMLElement>("#menus li").forEach((li) => li.addEventListener("click", () => (clicked = li.textContent ?? "")));
    };
    // as on the real WhatsApp, the menu listens below the row: on its name
    named("Yael").querySelector("span[title]")!.addEventListener("contextmenu", menu(["Archive chat", "Mark as unread", "Delete chat"]));
    expect(await markUnreadViaMenu(named("Yael"))).toBe(true);
    expect(clicked).toBe("mark as unreadMark as unread");
    expect(menuItemLabel(document.querySelector("#menus li")!)).toBe("Archive chat");
    named("Board").addEventListener("contextmenu", menu(["Archive chat", "Delete chat"]));
    expect(await markUnreadViaMenu(named("Board"), 300)).toBe(false);
  });
});

const CHAT = (ids: string[], body: string) => `
<div id="main"><header><span dir="auto" title="Board">Board</span></header><div role="application">
  <div data-id="${ids[0]}"><div class="copyable-text" data-pre-plain-text="[12:00, 20/12/2026] Dan: "><span class="selectable-text"><span>old</span></span></div></div>
  <div><span>3 unread messages</span></div>
  ${body}
</div></div>`;

const msg = (id: string, text: string, quote = "") =>
  `<div data-id="${id}"><div class="copyable-text" data-pre-plain-text="[13:00, 20/12/2026] Dan: ">${quote}<span class="selectable-text"><span>${text}</span></span></div></div>`;

describe("AI summary: the unread part of a chat", () => {
  it("finds WhatsApp's unread line and the messages after it", () => {
    document.body.innerHTML = CHAT(["A0"], msg("A1", "one") + msg("A2", "two") + msg("A3", "three"));
    expect(unreadDivider()?.textContent).toBe("3 unread messages");
    expect(rowsAfter(unreadDivider()!).map((r) => r.dataset.id)).toEqual(["A1", "A2", "A3"]);
  });

  it("tells a mention of him and a reply to him", () => {
    document.body.innerHTML = CHAT(
      ["A0"],
      msg("A1", "@Alex Stone can you send the deck?") +
        msg("A2", "@Alex are you in?") +
        msg("A3", "@Alexandra hi") +
        msg("A4", "agreed", '<div role="button" aria-label="Quoted message"><span dir="auto">You</span><span class="quoted-mention">my point</span></div>') +
        msg("A5", "agreed", '<div role="button" aria-label="Quoted message"><span dir="auto">Yael</span><span class="quoted-mention">her point</span></div>'),
    );
    const r = (id: string) => document.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
    expect(mentionsMe(r("A1"), "Alex Stone")).toBe(true);
    expect(mentionsMe(r("A2"), "Alex Stone")).toBe(true);
    expect(mentionsMe(r("A3"), "Alex Stone")).toBe(false);
    expect(mentionsMe(r("A1"), "")).toBe(false);
    expect(repliesToMe(r("A4"))).toBe(true);
    expect(repliesToMe(r("A5"))).toBe(false);
  });

  it("reads a person's phone number from the message ids, when they show it", () => {
    document.body.innerHTML = CHAT(["false_972501234567@c.us_A0"], "");
    expect(chatPhone()).toBe("972501234567");
    document.body.innerHTML = CHAT(["false_123456789012345@lid_A0"], "");
    expect(chatPhone()).toBe("");
  });

  it("reads the phone number from the chat's name when WhatsApp names the chat by its number", () => {
    document.body.innerHTML = CHAT(["3EB0A1"], "").replace(/Board/g, "+972 50-123-4567");
    expect(chatPhone()).toBe("972501234567");
    document.body.innerHTML = CHAT(["3EB0A1"], "").replace(/Board/g, "Dan 2");
    expect(chatPhone()).toBe("");
  });
});

describe("the AI search button's fallback", () => {
  it("finds a chat-list row by its exact name", () => {
    document.body.innerHTML = LIST;
    expect(rowName(rowNamed("Yael")!)).toBe("Yael");
    expect(rowNamed("Yae")).toBeNull();
  });
});

describe("the assistant's answers shown like received messages (on the left, the received colour)", () => {
  it("moves a right-aligned bubble left, gives it the received colour and hides its outgoing tail", () => {
    document.body.innerHTML = `<div id="main"><div role="application">
      <div data-id="A9"><div class="row" style="display:flex;justify-content:flex-end">
        <span data-icon="tail-out"></span>
        <div class="bubble" style="background-color:rgb(217, 253, 211);margin-left:auto">
          <div class="copyable-text" data-pre-plain-text="[10:01, 21/12/2026] Kenny: "><span class="selectable-text">Edith: the answer</span></div>
        </div></div></div></div></div>`;
    const row = document.querySelector<HTMLElement>("[data-id=A9]")!;
    showAsReceived(row, false);
    const flex = row.querySelector<HTMLElement>(".row")!;
    const bubble = row.querySelector<HTMLElement>(".bubble")!;
    expect(flex.style.justifyContent).toBe("flex-start");
    expect(bubble.style.marginLeft).toBe("0px");
    expect(bubble.style.backgroundColor).toMatch(/incoming-background|255, 255, 255|#fff/);
    expect(row.querySelector<HTMLElement>("[data-icon=tail-out]")!.style.display).toBe("none");
  });
  const BUBBLE = `<div class="row" style="display:flex;justify-content:flex-end"><span data-icon="tail-out"></span>
    <div class="bubble" style="background-color:rgb(217, 253, 211);margin-left:auto">
      <div class="copyable-text" data-pre-plain-text="[10:01, 21/12/2026] Kenny: "><span class="selectable-text">Edith: the answer</span></div></div></div>`;
  const page = () => {
    document.body.innerHTML = `<div id="main"><div role="application"><div data-id="A9">${BUBBLE}</div></div></div>`;
    return document.querySelector<HTMLElement>("[data-id=A9]")!;
  };
  it("WhatsApp redraws the bubble (an edit: the dots become the answer): it is styled again", () => {
    const row = page();
    showAsReceived(row, false);
    row.innerHTML = BUBBLE; // the edited message, drawn anew
    showAsReceived(row, false);
    expect(row.querySelector<HTMLElement>(".row")!.style.justifyContent).toBe("flex-start");
    expect(row.querySelector<HTMLElement>(".bubble")!.style.backgroundColor).toMatch(/incoming-background/);
  });
  it("WhatsApp resets a style it owns: it is set again", () => {
    const row = page();
    showAsReceived(row, false);
    row.querySelector<HTMLElement>(".bubble")!.style.backgroundColor = "rgb(217, 253, 211)";
    showAsReceived(row, false);
    expect(row.querySelector<HTMLElement>(".bubble")!.style.backgroundColor).toMatch(/incoming-background/);
  });
  it("undone: everything it set is taken away (a row reused for another message, another chat)", () => {
    const row = page();
    showAsReceived(row, false);
    undoReceived(row);
    expect(row.querySelector<HTMLElement>(".row")!.style.justifyContent).toBe("flex-end");
    expect(row.querySelector<HTMLElement>(".bubble")!.style.backgroundColor).toBe("rgb(217, 253, 211)");
    expect(row.querySelector<HTMLElement>("[data-icon=tail-out]")!.style.display).toBe("");
    expect(row.querySelector("[data-waai-set], [data-waai-received]")).toBeNull();
  });
});

describe("WhatsApp's main menu", () => {
  const menu = (labels: string[]) => {
    document.body.innerHTML = `<div role="application"><ul>${labels.map((l) => `<li data-animate-dropdown-item="true"><div aria-label="${l}">${l}</div></li>`).join("")}</ul></div>`;
    return [...document.querySelectorAll<HTMLElement>("li")];
  };
  it("is the one with Log out (Personal Settings goes just above it)", () => {
    const items = menu(["New group", "Starred messages", "Select chats", "Log out"]);
    expect(logOutItem(items)).toBe(items[3]);
  });
  it("found even when WhatsApp draws it inside the chat-list panel", () => {
    document.body.innerHTML = `<div id="side"><header><button aria-label="Menu"></button></header>
      <div role="application"><ul><li data-animate-dropdown-item="true"><div>Starred messages</div></li><li data-animate-dropdown-item="true"><div>Log out</div></li></ul></div>
      <div id="pane-side"><div role="application"><ul><li><span title="Dan">Dan</span></li></ul></div></div></div>`;
    for (const li of document.querySelectorAll("li")) li.getClientRects = () => [{}] as any;
    const items = openMenuItems();
    expect(items.map((i) => i.textContent?.trim())).toEqual(["Starred messages", "Log out"]);
  });
  it("a chat's menu has no Log out", () => {
    expect(logOutItem(menu(["Contact info", "Select messages", "Close chat"]))).toBeNull();
  });
});

describe("WhatsApp's left rail", () => {
  const item = (label: string, inner: string, badge = "", pressed = false) =>
    `<div><span><div><button aria-label="${label}" aria-pressed="${pressed}" type="button" data-navbar-item="true" data-navbar-item-selected="${pressed}">${inner}</button>${badge}</div></span></div>`;
  const svg = '<div><span aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M0 0"></path></svg></span></div>';
  const rail = (extra: string) =>
    `<div id="rail">${item("Chats", svg, '<div><span role="status">3</span></div>', true)}${item("Status", svg, '<div><span role="status"></span></div>')}${item("Communities", svg)}<hr>${extra}</div>`;
  it("where our button goes: before Meta AI's item, shaped like the last ordinary button that isn't the open tab", async () => {
    const { railSpot } = await import("../src/preload/dom");
    document.body.innerHTML = rail(item("Meta AI", "<img>") + item("Muse", "<div><img></div>"));
    const spot = railSpot()!;
    expect(spot.before?.querySelector("button")?.getAttribute("aria-label")).toBe("Meta AI");
    expect(spot.before?.parentElement?.id).toBe("rail");
    expect(spot.template.querySelector("button")?.getAttribute("aria-label")).toBe("Communities");
    expect(spot.rail.id).toBe("rail");
  });
  it("no Meta AI in the rail: at the end of it", async () => {
    const { railSpot } = await import("../src/preload/dom");
    document.body.innerHTML = rail("");
    const spot = railSpot()!;
    expect(spot.before).toBeNull();
    expect(spot.template.querySelector("button")?.getAttribute("aria-label")).toBe("Communities");
  });
  it("no rail (signing in, or WhatsApp changed it): nothing", async () => {
    const { railSpot } = await import("../src/preload/dom");
    document.body.innerHTML = `<div><button aria-label="Chats" data-navbar-item="true"></button></div>`;
    expect(railSpot()).toBeNull();
  });
});
