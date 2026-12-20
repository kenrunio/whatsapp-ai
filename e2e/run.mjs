// End-to-end: the real app (Electron, preload, main process, Settings window) against the
// stand-in WhatsApp page and the fake model. Screenshots go to e2e/out/.
//   npm run e2e
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { _electron as electron } from "playwright-core";
import electronPath from "electron";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "e2e", "out");
mkdirSync(out, { recursive: true });

const userData = mkdtempSync(path.join(tmpdir(), "waai-e2e-"));
const pics = path.join(userData, "Pictures");
mkdirSync(pics);
writeFileSync(path.join(pics, "acme logo.png"), Buffer.from("89504e470d0a1a0a", "hex"));
writeFileSync(path.join(userData, "settings.json"), JSON.stringify({ files: { folders: [pics] }, app: { closeToTray: false }, ai: { myName: "Alex Stone" } }));

let failures = 0;
const check = (ok, what) => {
  console.log(`${ok ? "✓" : "✗"} ${what}`);
  if (!ok) failures++;
};

// WA_AI_EXE=C:\dev\whatsapp-ai-build\win-unpacked\WhatsApp AI.exe tests the packaged app instead
const exe = process.env.WA_AI_EXE;
const app = await electron.launch({
  executablePath: exe ?? electronPath,
  args: exe ? [] : ["."],
  cwd: root,
  env: { ...process.env, WA_AI_FAKE: "1", WA_AI_USER_DATA: userData, WA_AI_URL: pathToFileURL(path.join(root, "e2e", "fixture", "whatsapp.html")).href },
});
try {
  const page = await app.firstWindow();
  await page.waitForSelector("#main header #waai-bar", { state: "visible", timeout: 15000 });
  check(
    await page.evaluate(() => document.getElementById("waai-bar").nextElementSibling?.querySelector('[aria-label="Video call"]') !== null),
    "the AI buttons sit in the chat's top bar, left of the video-call icon",
  );
  const icon = (act) => page.locator(`#waai-bar [data-act="${act}"]`).textContent();
  check((await icon("translate")) === "Aא" && (await page.locator('#waai-bar [data-act="chat"]').count()) === 0, "one Translate button, showing A ⇄ א");

  // received messages: a Translate link on the Hebrew ones only
  await page.waitForSelector(".waai-tr-btn");
  check((await page.locator(".waai-tr").count()) === 3, "Translate links on the 3 Hebrew messages (not on English or 👍)");
  const first = page.locator(".waai-tr").first();
  await first.locator(".waai-tr-btn").click();
  await first.locator(".waai-tr-text").waitFor({ state: "visible" });
  check((await first.locator(".waai-tr-text").textContent()).startsWith("[EN] היי אלכס"), "click Translate → the English shows under the message");
  check((await first.locator(".waai-tr-btn").textContent()) === "Hide translation", "…and the link becomes Hide translation");
  await page.screenshot({ path: path.join(out, "1-translated-message.png") });
  await first.locator(".waai-tr-btn").click();
  check(await first.locator(".waai-tr-text").isHidden(), "Hide translation hides it");
  const reply = page.locator(".waai-tr").last();
  await reply.locator(".waai-tr-btn").click();
  await reply.locator(".waai-tr-text").waitFor({ state: "visible" });
  check((await reply.locator(".waai-tr-text").textContent()) === "[EN] כמה זה עולה?", "a reply translates its own text, not the message it quotes");
  await reply.locator(".waai-tr-btn").click();

  // Translate with an empty message box: the messages on screen; again: hides them
  const shownCount = () => page.evaluate(() => [...document.querySelectorAll(".waai-tr-text")].filter((e) => !e.hidden).length);
  await page.locator('#waai-bar [data-act="translate"]').click();
  await page.waitForFunction(() => [...document.querySelectorAll(".waai-tr-text")].filter((e) => !e.hidden).length === 3);
  check(true, "Translate with an empty box translates the Hebrew messages on screen");
  await page.screenshot({ path: path.join(out, "4-translate-screen.png") });
  await page.locator('#waai-bar [data-act="translate"]').click();
  await page.waitForFunction(() => [...document.querySelectorAll(".waai-tr-text")].filter((e) => !e.hidden).length === 0);
  check((await shownCount()) === 0, "…and pressing it again hides them");

  // writing: To Hebrew, then Back to English
  const box = page.locator('#main footer [contenteditable="true"]');
  const boxText = () => page.evaluate(() => [...document.querySelectorAll("#main footer p")].map((p) => p.textContent).join("\n"));
  await box.click();
  await page.keyboard.type("Tuesday works for me, see you then");
  await page.keyboard.press("Alt+KeyT");
  await page.waitForFunction(() => document.querySelector("#main footer p")?.textContent?.startsWith("[HE]"));
  check((await boxText()) === "[HE] Tuesday works for me, see you then", "Alt+T replaces the English with the Hebrew");
  await page.locator('#waai-bar [data-act="back"]').waitFor({ state: "visible", timeout: 2000 }).catch(() => {});
  check(await page.locator('#waai-bar [data-act="back"]').isVisible(), "Back to English appears");
  await page.screenshot({ path: path.join(out, "2-translated-reply.png") });
  await page.keyboard.press("Alt+KeyE");
  await page.waitForFunction(() => !document.querySelector("#main footer p")?.textContent?.startsWith("[HE]"));
  await page.locator('#waai-bar [data-act="back"]').waitFor({ state: "hidden", timeout: 5000 });
  check((await boxText()) === "Tuesday works for me, see you then", "Alt+E (Back to English) restores exactly what was typed");
  check((await page.evaluate(() => window.__stalePastes)) === 0, "each paste replaced the whole message (the editor had seen the selection)");

  // changed after translating: Back translates what is there now, instead of restoring
  await page.keyboard.press("Alt+KeyT");
  await page.waitForFunction(() => document.querySelector("#main footer p")?.textContent?.startsWith("[HE]"));
  // …and the app is done with it (it checks the paste, and may paste again)
  const idle = () => page.waitForFunction(() => !document.getElementById("waai-bar").classList.contains("waai-working"));
  await idle();
  await box.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" 🙂");
  await page.keyboard.press("Alt+KeyE");
  await page.waitForFunction(() => document.querySelector("#main footer p")?.textContent?.startsWith("[EN]"));
  check((await boxText()) === "[EN] [HE] Tuesday works for me, see you then 🙂", "after editing the translation, Back translates the edited text");

  // typed in their language: Translate goes into mine
  const clear = async () => {
    await idle();
    await box.click();
    await page.keyboard.press("Control+KeyA");
    await page.keyboard.press("Backspace");
  };
  await clear();
  await page.keyboard.type("מחר בעשר בבוקר");
  await page.keyboard.press("Alt+KeyT");
  await page.waitForFunction(() => document.querySelector("#main footer p")?.textContent?.startsWith("[EN]"));
  check((await boxText()) === "[EN] מחר בעשר בבוקר", "Hebrew typed in the box translates into English");

  // {instructions}: Enter runs the AI instead of sending; a picture gets attached
  const sentBefore = await page.locator(".bubble-out").count();
  await clear();
  check((await page.evaluate(() => document.querySelector("#main footer [contenteditable]").innerText.trim())) === "", "the box is empty again");
  await page.keyboard.type("Sure {thank him} {send the acme logo picture}");
  await page.locator('#waai-bar [data-act="ai"].waai-hot').waitFor({ timeout: 2000 }).catch(() => {});
  check(await page.locator('#waai-bar [data-act="ai"].waai-hot').isVisible(), "the {AI} button lights up while there are instructions");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector("#main footer p")?.textContent === "Sure THANK HIM", null, { timeout: 15000 });
  check((await page.locator(".bubble-out").count()) === sentBefore, "Enter with {instructions} didn't send the message");
  check((await boxText()) === "Sure THANK HIM", "the instructions were carried out in place");
  await page.locator("#media-preview").waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
  const preview = await page.locator("#media-preview").textContent();
  check(preview.includes("acme logo.png (image/png"), `the picture found on disk was attached (${preview})`);
  await page.screenshot({ path: path.join(out, "3-instructions.png") });
  await page.evaluate(() => (document.getElementById("media-preview").style.display = "none"));
  await idle();
  await box.click();
  await page.keyboard.press("Enter");
  await page.waitForFunction((n) => document.querySelectorAll(".bubble-out").length === n + 1, sentBefore);
  check((await page.locator(".bubble-out").last().textContent()).includes("Sure THANK HIM"), "the second Enter sends it");

  // WhatsApp's send button: while the box holds { }, our {AI} button lies over it — steady while
  // WhatsApp redraws its button on every key — and {instructions} are carried out instead of sent
  const send = page.locator('#main footer [aria-label="Send"]');
  const aiSend = page.locator(".waai-send-ai");
  const onSend = () =>
    page.evaluate(() => {
      const r = document.querySelector('#main footer [aria-label="Send"]').getBoundingClientRect();
      return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest(".waai-send-ai")?.textContent ?? "the arrow";
    });
  const sentBySend = await page.locator(".bubble-out").count();
  await box.click();
  await page.keyboard.type("Ok {thank him}");
  await aiSend.waitFor({ state: "visible", timeout: 2000 }).catch(() => {});
  check((await onSend()) === "{AI}", `with { } in the box, {AI} shows in place of the send button (${await onSend()})`);
  await page.evaluate(() => {
    window.__covered = [];
    const t = setInterval(() => {
      const r = document.querySelector('#main footer [aria-label="Send"]').getBoundingClientRect();
      window.__covered.push(!!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest(".waai-send-ai"));
    }, 10);
    setTimeout(() => clearInterval(t), 800);
  });
  await page.keyboard.type(" :)", { delay: 80 });
  await page.waitForTimeout(700);
  const covered = await page.evaluate(() => window.__covered);
  check(covered.length > 40 && covered.every(Boolean), `…and stays, without flickering, while typing (${covered.filter(Boolean).length}/${covered.length})`);
  await page.screenshot({ path: path.join(out, "5-send-button-ai.png") });
  // while the AI works, {AI} is gone (so it's clear it was pressed, and it can't be pressed again)
  await page.evaluate(() => {
    window.__whileWorking = [];
    const look = () => {
      if (document.getElementById("waai-bar").classList.contains("waai-working"))
        window.__whileWorking.push(getComputedStyle(document.querySelector(".waai-send-ai")).display !== "none");
      if (document.querySelector("#main footer p")?.textContent !== "Ok THANK HIM :)") requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await aiSend.click();
  await page.waitForFunction(() => document.querySelector("#main footer p")?.textContent === "Ok THANK HIM :)", null, { timeout: 15000 });
  const whileWorking = await page.evaluate(() => window.__whileWorking);
  check(whileWorking.length > 0 && !whileWorking.includes(true), `{AI} disappears as soon as it is pressed, while the AI works (${whileWorking.length} frames)`);
  check((await page.locator(".bubble-out").count()) === sentBySend, "pressing it carries out the {instructions} instead of sending");
  await aiSend.waitFor({ state: "hidden", timeout: 2000 }).catch(() => {});
  check((await onSend()) === "the arrow", "…after which it is WhatsApp's send arrow again");
  await idle();
  await send.click();
  await page.waitForFunction((n) => document.querySelectorAll(".bubble-out").length === n + 1, sentBySend);
  check((await page.locator(".bubble-out").last().textContent()).includes("Ok THANK HIM :)"), "…and the next press of the send button sends the result");
  // the send button pressed from the keyboard
  await box.click();
  await page.keyboard.type("Hi {thank him}");
  await send.focus();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector("#main footer p")?.textContent === "Hi THANK HIM", null, { timeout: 15000 });
  check((await page.locator(".bubble-out").count()) === sentBySend + 1, "Enter on the focused send button carries out the {instructions} too");
  await clear();
  // braces that aren't an instruction are never sent either
  for (const [text, how] of [["see {} here", "Enter"], ["a { b", "the {AI} button"], ["c } d", "WhatsApp's own send button, reached anyway"]]) {
    await box.click();
    await page.keyboard.type(text);
    if (how === "Enter") await page.keyboard.press("Enter");
    else if (how === "the {AI} button") await aiSend.click();
    else await send.dispatchEvent("click");
    await page.waitForTimeout(300);
    check(
      (await page.locator(".bubble-out").count()) === sentBySend + 1 && (await boxText()) === text && (await page.locator(".waai-status").textContent()).startsWith("Not sent"),
      `"${text}" isn't sent by ${how} (and it says why)`,
    );
    await clear();
  }

  // Alt+Shift+T: the messages on screen, even with text in the box
  await box.click();
  await page.keyboard.type("draft");
  await page.keyboard.press("Alt+Shift+KeyT");
  await page.waitForFunction(() => [...document.querySelectorAll(".waai-tr-text")].filter((e) => !e.hidden).length === 3);
  check((await boxText()) === "draft", "Alt+Shift+T translates the messages on screen and leaves the draft alone");

  // a chat without a video-call icon (like some groups): the buttons go before the first icon
  await page.evaluate(() => document.querySelector('[aria-label="Video call"]').parentElement.remove());
  await page.waitForFunction(() => document.getElementById("waai-bar")?.nextElementSibling?.querySelector('[aria-label="Voice call"]'));
  check(true, "without a video icon the buttons sit before the next icon");

  // a group only admins can write in: no message box, Translate still translates the screen
  await page.keyboard.press("Alt+Shift+KeyT"); // hide the translations shown above
  await page.waitForFunction(() => [...document.querySelectorAll(".waai-tr-text")].every((e) => e.hidden));
  await page.evaluate(() => {
    window.__footer = document.querySelector("#main footer");
    window.__footer.remove();
  });
  await page.waitForTimeout(600);
  check(
    (await page.locator("#main header #waai-bar").isVisible()) && (await page.locator('#waai-bar [data-act="ai"]').isHidden()),
    "without a message box the Translate button stays (and {AI} hides)",
  );
  await page.locator('#waai-bar [data-act="translate"]').click();
  await page.waitForFunction(() => [...document.querySelectorAll(".waai-tr-text")].some((e) => !e.hidden));
  check(true, "…and Translate translates the messages on screen");
  await page.evaluate(() => document.querySelector("#main").append(window.__footer));

  // WhatsApp changed its page and the message box isn't found: Enter still never sends raw {instructions}
  const anyBox = page.locator('footer [contenteditable="true"]');
  const sentNow = await page.locator(".bubble-out").count();
  await page.evaluate(() => document.getElementById("app").append(window.__footer));
  await anyBox.click();
  await page.keyboard.press("Control+KeyA");
  await page.keyboard.type("Hi {his first name}");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
  check(
    (await page.locator(".bubble-out").count()) === sentNow && (await page.locator(".waai-status").textContent()).startsWith("Not sent"),
    "with the message box not found, Enter with {instructions} still doesn't send (and says why)",
  );
  await page.keyboard.press("Control+KeyA");
  await page.keyboard.press("Backspace");
  await page.evaluate(() => document.querySelector("#main").append(window.__footer));

  // Settings: in WhatsApp's ⋮ menu
  await page.locator('[aria-label="Menu"]').click();
  const item = page.locator('#menus li[data-waai="settings"]');
  await item.waitFor({ timeout: 3000 });
  check((await item.textContent()) === "Personal Settings" && (await page.locator("#menus li").last().getAttribute("data-waai")) === "settings", `the ⋮ menu ends with "Personal Settings" (${await item.textContent()})`);
  await page.screenshot({ path: path.join(out, "5-menu.png") });
  const [settings] = await Promise.all([app.waitForEvent("window"), item.click()]);
  check((await page.locator("#menus li").count()) === 0, "choosing it closes the menu");
  await settings.waitForSelector("#provider");
  check((await settings.locator("#theirLanguage").inputValue()) === "Hebrew", "Settings opens with the languages");
  await settings.locator("#test").click();
  await settings.waitForSelector("#testResult.ok", { timeout: 15000 });
  check((await settings.locator("#testResult").textContent()).startsWith("✓ Google Gemini"), "Settings › Test reaches the model");
  check((await settings.locator("#theirLanguage option").count()) > 25, "Settings offers a list of languages");
  await settings.locator("#theirLanguage").selectOption("French");
  await page.waitForFunction(() => document.querySelector('#waai-bar [data-act="translate"]')?.textContent === "AFR");
  check(true, "choosing French updates the Translate button at once (A ⇄ FR)");

  // Windows notifications: WhatsApp's notification (tag = the chat's id), then its sound
  const notify = (title, body, tag) => page.evaluate(([t, b, g]) => window.__notify(t, b, g), [title, body, tag]);
  const GROUP = "120363025246125244@g.us";
  const seen = (r) => r.shown && r.sound;
  const held = (r) => !r.shown && !r.sound;
  check(seen(await notify("Acme IR", "Dan‎: results out", GROUP)), "nothing blocked: a group notifies, with its sound");
  await settings.locator("#blockGroups").check();
  await page.waitForTimeout(600);
  check(await settings.locator("#allowPinnedGroups").isChecked(), "Block all groups: 'except pinned groups' starts ticked");
  check(held(await notify("Acme IR", "Dan‎: results out", GROUP)), "a group that isn't pinned is held back, sound and all");
  check(seen(await notify("Board", "Dan‎: see you", GROUP)), "a pinned group still notifies");
  check(seen(await notify("Acme IR", "Mentioned you: Dan‎: @Alex see this", GROUP)), "a mention in a blocked group still notifies");
  check(seen(await notify("Yael", "ok", "972541234567@c.us")), "personal chats still notify");
  check(seen(await notify("Acme IR", "📞 Incoming voice call", "3EB0C1D2")), "calls always ring");

  // right-click a chat in the list › Always notify
  await page.locator('#pane-side [role="row"]', { hasText: "Acme IR" }).click({ button: "right" });
  const always = page.locator('#menus li[data-waai="always-notify"]');
  await always.waitFor({ timeout: 3000 });
  const labels = await page.locator("#menus li").evaluateAll((lis) => lis.map((li) => li.querySelector("[aria-label]")?.getAttribute("aria-label") ?? li.textContent));
  check(labels.indexOf("Always notify") === labels.indexOf("Mute notifications") + 1, `a chat's right-click menu has "Always notify" under "Mute notifications" (${labels.join(", ")})`);
  check((await always.locator("svg").count()) === 1, "…with its bell icon and no submenu arrow (it has no submenu, unlike Mute)");
  await always.click();
  await page.waitForFunction(() => document.querySelector(".waai-status")?.textContent?.includes("will always notify"));
  check(seen(await notify("Acme IR", "Dan‎: results out", GROUP)), "…after which that group notifies again");
  await settings.bringToFront();
  await settings.evaluate(() => window.dispatchEvent(new Event("focus")));
  await settings.locator("#always li", { hasText: "Acme IR" }).waitFor({ timeout: 3000 });
  check(true, "…and it is listed in Personal Settings › Always notify");
  await page.locator('#pane-side [role="row"]', { hasText: "Acme IR" }).click({ button: "right" });
  await always.waitFor({ timeout: 3000 });
  check((await always.textContent()) === "Stop always notifying", "on a chat already in the list, the item reads 'Stop always notifying'");
  await page.keyboard.press("Escape");

  // with no chat open (no top bar to sit under), the confirmation still stays up to be read
  await page.evaluate(() => {
    window.__header = document.querySelector("#main header");
    window.__header.remove();
  });
  await page.waitForTimeout(400);
  await page.locator('#pane-side [role="row"]', { hasText: "Acme IR" }).click({ button: "right" });
  await always.waitFor({ timeout: 3000 });
  await always.click();
  await page.waitForTimeout(1500);
  check(
    (await page.locator(".waai-status").isVisible()) && (await page.locator(".waai-status").textContent()).includes("no longer always notifies"),
    "with no chat open, the confirmation stays on screen",
  );
  await page.evaluate(() => document.querySelector("#main").prepend(window.__header));

  await settings.locator("#blockPersonal").check();
  await page.waitForTimeout(600);
  check(held(await notify("Yael", "ok", "972541234567@c.us")), "Block all personal chats: a person who isn't pinned is held back");
  check(seen(await notify("Dan Amir", "מעולה", "972501234567@c.us")), "…a pinned person still notifies");

  // History: one press loads all the older messages WhatsApp has on this computer, behind a cover so
  // the chat stays at the bottom, up to where WhatsApp says older ones are only on the phone; pressed
  // again while it loads, it stops
  const history = page.locator('#waai-bar [data-act="history"]');
  const status = () => page.locator(".waai-status").textContent();
  const statusIs = (re) => page.waitForFunction((src) => new RegExp(src).test(document.querySelector(".waai-status")?.textContent ?? ""), re.source, { timeout: 40000 });
  const oldest = () =>
    page.evaluate(() => {
      const [d, m, y] = /(\d+)\/(\d+)\/(\d+)/.exec(document.querySelector("#main [data-pre-plain-text]").dataset.prePlainText).slice(1).map(Number);
      return new Date(y, m - 1, d).getTime();
    });
  const monthsAgo = (m) => {
    const d = new Date();
    d.setMonth(d.getMonth() - m);
    return d.getTime();
  };
  const DAY = 864e5;
  const atBottom = () => page.evaluate(() => (({ scrollTop, clientHeight, scrollHeight }) => scrollTop + clientHeight >= scrollHeight - 2)(document.getElementById("list")));
  const conv = page.locator('#waai-bar [data-act="converse"]');
  const inConv = (sel) => page.locator(`.waai-conv ${sel}`);
  const outCount = () => page.locator(".bubble-out").count();
  const lastOutText = () => page.locator(".bubble-out .selectable-text").last().textContent();
  const boxNow = () => page.evaluate(() => document.querySelector("#main footer [contenteditable]").innerText.trim());
  const hot = () => conv.evaluate((b) => b.classList.contains("waai-hot"));
  const sentMore = (n, timeout = 20000) => page.waitForFunction((k) => document.querySelectorAll(".bubble-out").length > k, n, { timeout });
  const fillForm = async (max, wait, first = false, standing) => {
    if (standing !== undefined) await inConv('[name="standing"]').fill(standing);
    await inConv('[name="instructions"]').fill("My panels stopped producing on Monday.");
    await inConv('[name="target"]').fill("A technician visit is booked.");
    await inConv('[name="maxReplies"]').fill(String(max));
    await inConv('[name="waitSec"]').fill(String(wait));
    await inConv('[name="startFirst"]').setChecked(first);
  };
  const startConv = async (max = 5, wait = 5, first = false, standing) => {
    await conv.click();
    await fillForm(max, wait, first, standing);
    await inConv('[data-act="start"]').click();
    await statusIs(/AI conversation started/);
  };
  const stopConv = async () => {
    await conv.click();
    await inConv('[data-act="stop"]').click();
    await statusIs(/AI conversation stopped\./);
    await inConv('[data-act="close"]').click();
  };

  // an AI conversation started where older messages must be loaded first: WhatsApp drops the newest
  // rows while the list is scrolled up and brings them back a moment after it is down again — my own
  // message among them is not one I just sent (the e2e run's waits are a tenth as long)
  await conv.click();
  check(await inConv('[name="startFirst"]').isChecked(), "the form starts with 'Start by sending a message' ticked");
  await inConv('[data-act="close"]').click();
  // a chat longer than the screen (as a real one is), my message from the phone newest; its oldest
  // message a day after the 12th, so its date can't be read month-first
  await page.evaluate(() => {
    const d = new Date();
    if (d.getDate() <= 12) d.setDate(0);
    window.__receive("Your ticket is open", d.getTime());
    for (let i = 1; i <= 10; i++) window.__receive(`Update ${i} from the installer`);
    window.__fromPhone("Any update on the panels?");
  });
  await conv.click();
  await fillForm(3, 60);
  await inConv('[name="days"]').fill("30");
  await inConv('[data-act="start"]').click();
  await statusIs(/AI conversation started/);
  await page.waitForTimeout(1500);
  const drops = await page.evaluate(() => window.__drops ?? 0);
  check(drops > 0 && (await hot()), `starting after loading older messages isn't taken for me taking over (${drops} drops; ${await status()})`);
  await stopConv();

  // while it loads: is the list hidden whenever it isn't at the bottom?
  const watch = () =>
    page.evaluate(() => {
      window.__hidden = [];
      const look = () => {
        const l = document.getElementById("list");
        if (l.scrollTop + l.clientHeight < l.scrollHeight - 2) window.__hidden.push(!!document.querySelector(".waai-history-cover"));
        if (/^Loading/.test(document.querySelector(".waai-status")?.textContent ?? "") || !window.__hidden.length) requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
  await history.click();
  await history.click();
  await statusIs(/^Stopped/).catch(() => {});
  check((await status()).startsWith("Stopped"), `pressing History again while it loads stops it (${await status()})`);
  await watch();
  const t0 = Date.now();
  await history.click();
  await statusIs(/only on your phone/);
  check(
    (await oldest()) <= monthsAgo(9) + 5 * DAY && (await oldest()) > monthsAgo(9) - 5 * DAY && (await page.evaluate(() => window.__noticeClicks)) === 0 && Date.now() - t0 < 20000,
    `one press loads all the history this computer has, up to WhatsApp's "only on your phone" notice, without clicking it (${await status()})`,
  );
  const hidden = await page.evaluate(() => window.__hidden);
  check(hidden.length > 0 && hidden.every(Boolean) && (await atBottom()) && !(await page.locator(".waai-history-cover").count()), `…behind a cover, so the chat stays at the bottom (${hidden.filter(Boolean).length}/${hidden.length} frames)`);
  await history.click();
  await statusIs(/only on your phone/);
  check(true, "…and says so again on the next press");
  await page.screenshot({ path: path.join(out, "7-history.png") });

  // ---- AI conversation (the e2e run's waits are a tenth as long) ----
  check(await conv.isVisible(), "the AI conversation button is in the chat's top bar");
  await conv.click();
  await fillForm(3, 5);
  await inConv('[name="target"]').fill("");
  await inConv('[data-act="start"]').click();
  check(/target/i.test(await page.locator(".waai-conv-error").textContent()) && !(await hot()), "Start without a target says what's missing and starts nothing");
  await page.screenshot({ path: path.join(out, "8-conversation-form.png") });
  await inConv('[data-act="close"]').click();

  await page.evaluate(() => window.__fromPhone("Any news?"));
  await startConv(3, 5, false, "No emoji. Keep it short.");
  check(await hot(), "started: the button lights up");
  let n = await outCount();
  await page.evaluate(() => {
    window.__boxes = [];
    const look = () => {
      window.__boxes.push(document.querySelector("#main footer [contenteditable]").innerText.trim());
      if (window.__boxes.length < 3000) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
    window.__receive("when can you come?");
  });
  await sentMore(n);
  const reply1 = "Reply 1: when can you come?";
  const typed = await page.evaluate(() => window.__boxes);
  check((await lastOutText()) === reply1, `their message is answered and sent (${await lastOutText()})`);
  check(typed.some((t) => t.length > 0 && t.length < reply1.length && reply1.startsWith(t)), "…typed into the box a piece at a time first");
  check((await boxNow()) === "", "…and the box is empty after sending");

  n = await outCount();
  await page.evaluate(() => {
    window.__receive("a");
    setTimeout(() => window.__receive("b"), 150);
  });
  await sentMore(n);
  await page.waitForTimeout(1500);
  check((await outCount()) === n + 1 && (await lastOutText()) === "Reply 2: b", `two quick messages get one reply, to the latest (${await lastOutText()})`);
  await stopConv();
  check(!(await hot()), "Stop in its panel stops it");

  await page.evaluate(() => window.__fromPhone("ok"));
  await startConv(5, 60);
  n = await outCount();
  await page.evaluate(() => window.__receive("x"));
  await page.waitForFunction(() => document.querySelector("#main footer [contenteditable]").innerText.trim().length > 0, null, { timeout: 20000 });
  await stopConv();
  await page.waitForTimeout(800);
  check((await boxNow()) === "" && (await outCount()) === n, "Stop while it types: its text is taken out and nothing is sent");

  await page.evaluate(() => window.__fromPhone("ok"));
  await startConv(5);
  await page.evaluate(() => window.__fromPhone("I'll handle it"));
  await statusIs(/you took over/);
  check(!(await hot()), "a message of mine sent from the phone stops it (you took over)");

  await startConv(5);
  n = await outCount();
  await page.evaluate(() => window.__receive("are you a bot?"));
  await statusIs(/handed back to you/);
  check((await outCount()) === n && (await boxNow()) === "" && !(await hot()), "asked whether it's a bot: nothing sent, handed back to me");

  await page.evaluate(() => window.__fromPhone("ok"));
  await startConv(1);
  n = await outCount();
  await page.evaluate(() => window.__receive("q"));
  await statusIs(/1 reply sent — target not reached/);
  check((await outCount()) === n + 1 && !(await hot()), "with 1 reply allowed: one reply, then it stops");

  await page.evaluate(() => window.__fromPhone("ok"));
  await startConv(5);
  n = await outCount();
  await page.evaluate(() => window.__receive("ok, it's booked"));
  await statusIs(/target reached/i);
  check((await lastOutText()) === "Great, thanks!" && (await outCount()) === n + 1 && !(await hot()), "target reached: the closing message is sent and it stops");

  await page.evaluate(() => window.__fromPhone("ok"));
  await startConv(5, 30);
  n = await outCount();
  const rename = (name) => page.evaluate((v) => {
    const s = document.querySelector("#main header .title span");
    s.title = v;
    s.textContent = v;
  }, name);
  await page.evaluate(() => window.__receive("hello?"));
  await rename("Yael");
  await page.waitForTimeout(5000);
  check((await outCount()) === n, "in another chat it waits: nothing sent");
  await rename("Dan Amir");
  await sentMore(n);
  check((await lastOutText()) === "Reply 1: hello?", `…and answers once that chat is open again (${await lastOutText()})`);
  await stopConv();

  // standing instructions: kept for every chat; this chat's instructions kept only for it
  await conv.click();
  check((await inConv('[name="standing"]').inputValue()) === "No emoji. Keep it short." && (await inConv('[name="instructions"]').inputValue()) !== "", "the form remembers the standing instructions and this chat's instructions");
  await inConv('[data-act="close"]').click();
  await rename("Yael");
  await conv.click();
  check((await inConv('[name="standing"]').inputValue()) === "No emoji. Keep it short." && (await inConv('[name="instructions"]').inputValue()) === "", "…in another chat: the same standing instructions, empty instructions");
  await inConv('[data-act="close"]').click();
  await rename("Dan Amir");

  // it writes first: no message from them needed
  await page.evaluate(() => window.__fromPhone("ok"));
  await startConv(5, 5, true);
  n = await outCount();
  await sentMore(n);
  check((await lastOutText()) === "Opening: A technician visit is booked." && (await hot()), `ticked, it writes the first message itself (${await lastOutText()})`);
  await page.waitForTimeout(2000);
  check((await outCount()) === n + 1, "…then waits for them");
  await page.evaluate(() => window.__receive("tuesday?"));
  await sentMore(n + 1);
  check((await lastOutText()) === "Reply 2: tuesday?", `…and answers them (${await lastOutText()})`);
  await stopConv();

  // WhatsApp turns ":)" into an emoji as it is typed: the AI's own text, as WhatsApp shows it
  await page.evaluate(() => {
    window.__emojify = true;
    window.__fromPhone("ok");
  });
  await startConv(5);
  n = await outCount();
  await page.evaluate(() => window.__receive("great :) thanks"));
  await sentMore(n);
  check((await lastOutText()) === "Reply 1: great 🙂 thanks" && (await hot()), `a reply WhatsApp changes as it is typed (":)" → emoji) is still sent (${await lastOutText()})`);
  await page.evaluate(() => (window.__emojify = false));
  await stopConv();

  // another chat with the same name (two numbers of one company): it doesn't answer there
  await page.evaluate(() => window.__fromPhone("ok"));
  await startConv(5);
  n = await outCount();
  const saved = await page.evaluate(() => {
    const list = document.getElementById("list");
    const html = list.innerHTML;
    list.innerHTML = "";
    window.__receive("hi, who is this?");
    return html;
  });
  await page.waitForTimeout(4000);
  check((await outCount()) === 0 && /paused/i.test(await status()), `in another chat with the same name it doesn't answer (${await status()})`);
  await page.evaluate((html) => (document.getElementById("list").innerHTML = html), saved);
  await stopConv();

  // ---- AI summary -------------------------------------------------------------------------------------
  const savedSettings = () => JSON.parse(readFileSync(path.join(userData, "settings.json"), "utf8"));
  const lastRunAt = () => savedSettings().summary?.lastRun?.at ?? 0;
  const ranSince = async (before) => {
    for (let i = 0; i < 300 && lastRunAt() === before; i++) await page.waitForTimeout(100);
    return savedSettings().summary.lastRun;
  };
  const texts = (chat) => page.evaluate((c) => window.__chatTexts(c), chat);
  const marked = (chat) =>
    page.evaluate((c) => !![...document.querySelectorAll('#pane-side [role="row"]')].find((r) => r.querySelector("span[title]").title === c)?.querySelector('[aria-label*="unread" i]'), chat);
  const SELF = "Alex Stone (You)";
  const openSummary = async () => {
    await page.locator('[aria-label="Menu"]').click();
    await page.locator('#menus li[data-waai="summary"]').click();
    await page.locator(".waai-summary").waitFor({ state: "visible" });
  };
  const inSum = (sel) => page.locator(`.waai-summary ${sel}`);
  const summarizeNow = async () => {
    const before = lastRunAt();
    await openSummary();
    await inSum('[data-act="now"]').click();
    return ranSince(before);
  };

  await page.locator('[aria-label="Menu"]').click();
  await page.locator('#menus li[data-waai="summary"]').waitFor({ timeout: 3000 });
  const order = await page.evaluate(() => [...document.querySelectorAll("#menus li")].map((li) => li.dataset.waai || li.querySelector("[aria-label]")?.getAttribute("aria-label")));
  check(order.indexOf("summary") === order.indexOf("Export chat") - 1 && order.at(-1) === "settings", `AI summary sits above Export chat in the ⋮ menu (${order.join(", ")})`);
  await page.locator('#menus li[data-waai="summary"]').click();
  await inSum('[name="enabled"]').check();
  await inSum('[name="count"]').fill("2");
  await inSum('[name="time"]').nth(0).fill("08:00");
  await inSum('[name="time"]').nth(1).fill("18:00");
  await page.screenshot({ path: path.join(out, "summary-dialog.png") });
  await inSum('[data-act="save"]').click();
  await page.locator(".waai-summary").waitFor({ state: "detached" });
  check(savedSettings().summary.enabled === true && JSON.stringify(savedSettings().summary.times) === "[480,1080]", `the dialog saves 2 times a day (${JSON.stringify(savedSettings().summary)})`);

  // Summarize now: Board (3 unread, one mentions him) and Yael (2 unread) are read; Acme IR is only marked unread
  let before = lastRunAt();
  await page.evaluate(() => {
    window.__opened = [];
    window.__onOpen = (c) => window.__opened.push(c);
  });
  await openSummary();
  await inSum('[data-act="now"]').click();
  await page.locator("#waai-summary-cover").waitFor({ state: "visible", timeout: 5000 });
  check((await page.locator("#waai-summary-cover progress").count()) === 1 && (await page.locator('#waai-summary-cover [data-act="stop"]').count()) === 1, "Summarize now shows the cover, with a progress bar and Stop");
  await page.screenshot({ path: path.join(out, "summary-cover.png") });
  let run = await ranSince(before);
  let sent = (await texts(SELF)).at(-1) ?? "";
  check(
    /^\*WhatsApp summary · \d\d:\d\d, /.test(sent) &&
      sent.includes("*People*") &&
      sent.includes("• *Yael* (2) – Summary: bring wine (after: hi). wa.me/972521112233") &&
      sent.includes("*Groups*") &&
      sent.includes("• *Board* (3) – For you: @Alex Stone can you send the deck? Other discussions: topics in Board.") &&
      sent.includes("Still unread from earlier: Acme IR") &&
      run.chats === 2 &&
      !run.error,
    `…then sends one summary to your own chat (${JSON.stringify(sent)} ${JSON.stringify(run)} ${await status()})`,
  );
  check((await marked("Board")) && (await marked("Yael")) && (await marked(SELF)) && (await marked("Acme IR")), "the chats read are unread again, and so is your own chat");
  const opened = await page.evaluate(() => window.__opened.filter((c) => c === "Board" || c === "Yael"));
  await page.evaluate(() => (window.__onOpen = null));
  check(JSON.stringify(opened) === '["Yael","Board"]', `people are read before groups (${JSON.stringify(opened)})`);
  check((await page.locator("#main header .title span").textContent()) === "Dan Amir", "you're back in the chat you had open");
  await page.screenshot({ path: path.join(out, "summary-sent.png") });

  n = (await texts(SELF)).length;
  run = await summarizeNow();
  check((await texts(SELF)).length === n && run.chats === 0, "nothing new → nothing sent");

  // he reads Board on his phone while the run is in Yael (people come first): Board is left alone
  await page.evaluate(() => {
    window.__receiveIn("Board", "the venue is booked");
    window.__receiveIn("Yael", "are you coming?");
    window.__onOpen = (c) => c === "Yael" && window.__readOnPhone("Board");
  });
  run = await summarizeNow();
  sent = (await texts(SELF)).at(-1) ?? "";
  await page.evaluate(() => (window.__onOpen = null));
  check(sent.includes("*Yael* (1)") && !sent.includes("Board") && !(await marked("Board")) && (await marked("Yael")), `a chat read mid-run is left alone (${JSON.stringify(sent)})`);
  check(
    sent.includes("wa.me/972521112233") && (await page.evaluate(() => window.__infoOpened)) === 1 && savedSettings().summary.phones?.yael === "972521112233" && !(await page.locator("#info").count()),
    `a person's number is looked up once in Contact info, then remembered (${await page.evaluate(() => window.__infoOpened)}, ${JSON.stringify(savedSettings().summary.phones)})`,
  );

  // a scheduled run right after a summary (another PC sent it): nothing read, nothing sent
  await page.evaluate(() => window.__receiveIn("Yael", "still there?"));
  n = (await texts(SELF)).length;
  before = lastRunAt();
  await app.evaluate(() => globalThis.__waaiSummary.start(false));
  run = await ranSince(before);
  check((await texts(SELF)).length === n && run.error === "Sent from another PC" && (await page.evaluate(() => !!document.querySelector('#pane-side [aria-label="1 unread message"]'))), `a scheduled run right after a summary does nothing (${run.error})`);

  // Stop: nothing sent, the chat stays unread
  await page.evaluate(() => {
    const mo = new MutationObserver(() => {
      const b = document.querySelector('#waai-summary-cover [data-act="stop"]');
      if (b) {
        mo.disconnect();
        b.click();
      }
    });
    mo.observe(document.body, { childList: true, subtree: true });
  });
  n = (await texts(SELF)).length;
  run = await summarizeNow();
  check((await texts(SELF)).length === n && run.error === "Stopped" && (await marked("Yael")), `Stop sends nothing and leaves the chats unread (${run.error})`);

  // Stop while the AI is writing (it takes 6 s here): the cover goes at once, nothing is sent
  await page.evaluate(() => {
    window.__receiveIn("Yael", "slow summary please");
    const mo = new MutationObserver(() => {
      if (document.querySelector(".waai-summary-step")?.textContent === "Writing the summary…") {
        mo.disconnect();
        window.__stoppedAt = Date.now();
        document.querySelector('#waai-summary-cover [data-act="stop"]').click();
      }
    });
    mo.observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  n = (await texts(SELF)).length;
  run = await summarizeNow();
  let took = await page.evaluate(() => Date.now() - window.__stoppedAt);
  check(run.error === "Stopped" && took < 2500 && (await marked("Yael")), `Stop works while the summary is being written (${run.error}, ${took} ms)`);
  await page.waitForTimeout(6000);
  check((await texts(SELF)).length === n, "…and the late answer isn't sent");

  // the chat he had open got a message while the window wasn't in front: still unread afterwards
  await page.evaluate(() => window.__receiveIn(window.__current, "are you free at 5?", true));
  const openChat = await page.evaluate(() => window.__current);
  n = (await texts(SELF)).length;
  run = await summarizeNow();
  sent = (await texts(SELF)).at(-1) ?? "";
  check(
    !run.error && run.chats >= 1 && sent.includes(`*${openChat}*`) && (await page.evaluate(() => window.__current)) === openChat && (await marked(openChat)),
    `going back to the chat he had open leaves it unread (${openChat}, ${JSON.stringify(run)}, marked ${await marked(openChat)}, ${JSON.stringify(sent.slice(0, 200))})`,
  );

  // "Mark as unread" missing from the row's menu: the run stops at once and says so
  await page.evaluate(() => {
    window.__receiveIn("Yael", "one more thing");
    window.__noMarkUnread = true;
  });
  n = (await texts(SELF)).length;
  run = await summarizeNow();
  await page.evaluate(() => (window.__noMarkUnread = false));
  sent = (await texts(SELF)).at(-1) ?? "";
  check(
    !run.error && (await texts(SELF)).length === n + 1 && sent.includes("Read but couldn't mark unread again: Yael") && /couldn't mark Yael unread again/i.test(await status()),
    `mark-as-unread missing: the run carries on and names the chat (${run.error}, ${JSON.stringify(sent.slice(-120))})`,
  );

  // a chat that won't open: skipped, named, still unread; the others are summarised
  await page.evaluate(() => {
    window.__receiveIn("Board", "minutes attached");
    window.__receiveIn("Yael", "call me");
    window.__noOpen = "Board";
  });
  n = (await texts(SELF)).length;
  run = await summarizeNow();
  await page.evaluate(() => (window.__noOpen = null));
  sent = (await texts(SELF)).at(-1) ?? "";
  check(
    !run.error && sent.includes("*Yael*") && sent.includes("Couldn't read (open it to check): Board") && (await marked("Board")) && (await marked("Yael")),
    `a chat that won't open is skipped and named (${run.error}, ${JSON.stringify(sent.slice(-120))})`,
  );

  // a community: its row opens its group, whose top bar names the group first; it is read all the same
  await page.evaluate(() => window.__receiveIn("Firefly", "meeting moved to 6"));
  run = await summarizeNow();
  sent = (await texts(SELF)).at(-1) ?? "";
  check(!run.error && sent.includes("*Firefly* (1)") && !sent.includes("Couldn't read") && (await marked("Firefly")), `a community is read (${run.error}, ${JSON.stringify(sent.slice(-160))})`);

  // the warning: Not now skips the run
  before = lastRunAt();
  await app.evaluate(() => globalThis.__waaiSummary.warn());
  await page.locator(".waai-summary-warn").waitFor({ state: "visible", timeout: 3000 });
  check(/AI summary starts in \d+s/.test(await page.locator(".waai-summary-warn").textContent()), "the warning counts down");
  await page.locator('.waai-summary-warn [data-act="skip"]').click();
  run = await ranSince(before);
  check(run.error === "Skipped" && (await page.locator(".waai-summary-warn").count()) === 0, "the warning's Not now skips the run");

  // his own chat archived (not in the chat list): opened from New chat › Message yourself
  await page.evaluate(() => {
    window.__archive("Alex Stone (You)");
    window.__receiveIn("Yael", "one last thing");
  });
  n = (await texts(SELF)).length;
  run = await summarizeNow();
  check(!run.error && (await texts(SELF)).length === n + 1, `his own chat not in the list: opened from New chat (${JSON.stringify(run)})`);
  // …and a scheduled run right after it sees that summary in his own chat
  await page.evaluate(() => window.__receiveIn("Yael", "and another"));
  n = (await texts(SELF)).length;
  before = lastRunAt();
  await app.evaluate(() => globalThis.__waaiSummary.start(false));
  run = await ranSince(before);
  check(run.error === "Sent from another PC" && (await texts(SELF)).length === n, `…and the check for another PC's summary looks inside it (${run.error})`);

  await settings.setViewportSize({ width: 720, height: 1400 });
  await settings.screenshot({ path: path.join(out, "6-settings.png"), fullPage: true });
} catch (e) {
  failures++;
  console.error("✗", e);
  const w = app.windows()[0];
  if (w) await w.screenshot({ path: path.join(out, "failure.png") }).catch(() => {});
} finally {
  await app.close();
}
console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
