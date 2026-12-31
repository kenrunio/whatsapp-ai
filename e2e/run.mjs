// End-to-end: the real app (Electron, preload, main process, Settings window) against the
// stand-in WhatsApp page and the fake model. Screenshots go to e2e/out/.
//   npm run e2e
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

// WA_AI_EXE=C:\dev\whatsapp-ai-build\win-unpacked\WhatsApp Edith.exe tests the packaged app instead
const exe = process.env.WA_AI_EXE;
const app = await electron.launch({
  executablePath: exe ?? electronPath,
  args: exe ? [] : ["."],
  cwd: root,
  // no built-in Google client, as in the public installer: Personal Settings shows the Set up Google guide
  env: { ...process.env, WA_AI_FAKE: "1", WA_AI_NO_GOOGLE_CLIENT: "1", WA_AI_USER_DATA: userData, WA_AI_URL: pathToFileURL(path.join(root, "e2e", "fixture", "whatsapp.html")).href },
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

  // he moves to another chat while the AI works: its answer isn't written into that chat's box
  {
    const from = await page.evaluate(() => window.__current);
    await box.click();
    await page.keyboard.type("{slow reply: say hello}");
    await page.locator('#waai-bar [data-act="ai"]').click();
    await page.waitForTimeout(300);
    await page.evaluate(() => window.__openChat("Acme IR"));
    await page.waitForFunction(() => /another chat/i.test(document.querySelector(".waai-status")?.textContent ?? ""), null, { timeout: 8000 }).catch(() => {});
    check((await boxText()) === "{slow reply: say hello}" && /another chat/i.test(await page.locator(".waai-status").textContent()), `moved to another chat while the AI worked: nothing is written there, and it says so (${await page.locator(".waai-status").textContent()})`);
    await page.evaluate((n) => window.__openChat(n), from);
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

  // Settings: an icon in WhatsApp's left rail, just above Meta AI, looking like the rail's own buttons
  const railBtn = page.locator('#rail [data-waai="rail-settings"] button');
  await railBtn.waitFor({ timeout: 5000 });
  const railNow = await page.locator("#rail button").evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-label")));
  check(railNow.indexOf("Personal Settings") === railNow.indexOf("Meta AI") - 1 && railNow.filter((l) => l === "Personal Settings").length === 1, `the left rail has Personal Settings just above Meta AI, once (${JSON.stringify(railNow)})`);
  const railLook = await railBtn.evaluate((b) => ({ title: b.title, pressed: b.getAttribute("aria-pressed"), nav: b.hasAttribute("data-navbar-item"), svgs: b.querySelectorAll("svg").length, badge: !!b.closest("[data-waai]").querySelector('[role="status"]'), w: Math.round(b.getBoundingClientRect().width) }));
  check(railLook.title === "Personal Settings" && railLook.pressed === "false" && !railLook.nav && railLook.svgs === 1 && !railLook.badge && railLook.w === 40, `…with its own icon, the rail's size, no unread badge, and not one of WhatsApp's own tabs (${JSON.stringify(railLook)})`);
  await page.screenshot({ path: path.join(out, "5-rail.png"), clip: { x: 0, y: 0, width: 420, height: 420 } });
  const [fromRail] = await Promise.all([app.waitForEvent("window"), railBtn.click()]);
  await fromRail.waitForSelector("#provider");
  check(true, "clicking it opens Personal Settings");
  await fromRail.close();
  // About: the last item of WhatsApp's main menu, under Log out; it says what the app is and how to use it
  await page.locator('#side [aria-label="Menu"]').click();
  const aboutItem = page.locator('#menus li[data-waai="about"]');
  await aboutItem.waitFor({ timeout: 3000 });
  const [about] = await Promise.all([app.waitForEvent("window"), aboutItem.click()]);
  await about.waitForSelector("#version");
  check((await page.locator("#menus li").count()) === 0, "choosing About closes the menu");
  const aboutText = await about.locator("body").innerText();
  check((await about.locator("h1").textContent()) === "WhatsApp Edith" && /^Version \d+\.\d+\.\d+$/.test((await about.locator("#version").textContent()) ?? ""), `About names the app and its version (${await about.locator("#version").textContent()})`);
  check(/Alt\+T/.test(aboutText) && /\{say I'll be ten minutes late\}/.test(aboutText) && /Personal Settings/.test(aboutText) && /no connection to WhatsApp or Meta/.test(aboutText) && /MIT licence/.test(aboutText) && /Safeguards/.test(aboutText), "About says how to translate, give an instruction and reach Personal Settings, whose app it is and isn't, and its safeguards");
  check((await about.locator("a, button, input").count()) === 0 && (await about.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)), "About has nothing to press and no sideways scroll");
  await about.screenshot({ path: path.join(out, "5-about.png") });
  await about.emulateMedia({ colorScheme: "dark" });
  await about.screenshot({ path: path.join(out, "5-about-dark.png"), fullPage: true });
  await about.emulateMedia({ colorScheme: null });
  // the window closes under the key press
  await Promise.all([about.waitForEvent("close", { timeout: 3000 }).catch(() => {}), about.keyboard.press("Escape").catch(() => {})]);
  check(about.isClosed(), "Escape closes About");
  // also in WhatsApp's main menu (the ⋮ above the chat list), just above Log out; not in a chat's ⋮ menu
  await page.locator('#main [aria-label="Menu"]').click();
  await page.locator("#menus li").first().waitFor({ timeout: 3000 });
  await page.waitForTimeout(400);
  check((await page.locator('#menus li[data-waai="settings"]').count()) === 0, "a chat's ⋮ menu has no Personal Settings");
  await page.keyboard.press("Escape");
  await page.locator('#side [aria-label="Menu"]').click();
  const item = page.locator('#menus li[data-waai="settings"]');
  await item.waitFor({ timeout: 3000 });
  const mainLabels = await page.locator("#menus li").evaluateAll((lis) => lis.map((li) => li.querySelector("div[aria-label]")?.getAttribute("aria-label") ?? li.textContent.trim()));
  check((await item.textContent()) === "Personal Settings" && mainLabels.at(-3) === "Personal Settings" && mainLabels.at(-2) === "Log out" && mainLabels.at(-1) === "About", `WhatsApp's main menu has "Personal Settings" just above Log out and "About" under it (${JSON.stringify(mainLabels)})`);
  await page.screenshot({ path: path.join(out, "5-menu.png") });
  const [settings] = await Promise.all([app.waitForEvent("window"), item.click()]);
  check((await page.locator("#menus li").count()) === 0, "choosing it closes the menu");
  await settings.waitForSelector("#provider");
  check((await settings.locator("#theirLanguage").inputValue()) === "Hebrew", "Settings opens with the languages");
  // Set up Google: with no client file, the guide shows its five steps; a wrong file is refused, the right one ends the guide
  const guide = settings.locator("#googleGuide");
  check((await guide.isVisible()) && (await guide.locator("ol > li").count()) === 5 && (await guide.locator("button[data-step]").count()) === 4 && (await settings.locator("#googleSignIn").isHidden()), "no Google client file: the Set up Google guide shows five steps, four of them opening a Google page, and no Sign in yet");
  const guideNumbers = await guide.locator("ol > li").evaluateAll((lis) => lis.map((li) => getComputedStyle(li, "::before").content));
  check(guideNumbers.length === 5 && guideNumbers.every((c) => /counter\(guide\)/.test(c)), `…and each step is numbered (${JSON.stringify(guideNumbers[0])})`);
  await guide.screenshot({ path: path.join(out, "5-google-guide.png") });
  const refused = await settings.evaluate(() => window.settingsApi.importGoogleClientText(JSON.stringify({ web: { client_id: "1", client_secret: "s" } })));
  check(!refused.ok && /Desktop app/.test(refused.error) && (await guide.isVisible()), `a "Web application" client file is refused (${JSON.stringify(refused.error)})`);
  await settings.locator("#googleDrop").evaluate((el) => {
    const dt = new DataTransfer();
    dt.items.add(new File([JSON.stringify({ installed: { client_id: "1-abc.apps.googleusercontent.com", client_secret: "s" } })], "client_secret.json", { type: "application/json" }));
    el.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  await settings.locator("#googleSignIn").waitFor({ state: "visible", timeout: 3000 });
  check((await guide.isHidden()) && /hasn't verified this app/.test((await settings.locator("#googleNote").textContent()) ?? ""), "dropping a Desktop app client file ends the guide: Sign in with Google shows, with what Google's warning means");
  await settings.screenshot({ path: path.join(out, "5-google-ready.png") });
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

  // ---- AI summary (reads WhatsApp's own data: e2e/fixture/fake-wa.js) --------------------------------
  const savedSettings = () => JSON.parse(readFileSync(path.join(userData, "settings.json"), "utf8"));
  const lastRunAt = () => savedSettings().summary?.lastRun?.at ?? 0;
  const ranSince = async (before) => {
    for (let i = 0; i < 300 && lastRunAt() === before; i++) await page.waitForTimeout(100);
    return savedSettings().summary.lastRun;
  };
  const fakeState = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__fakeWa.state)));
  // set up in Personal Settings, under the AI assistant
  const summarizeNow = async () => {
    const before = lastRunAt();
    await settings.locator("#sumNow:not([disabled])").click();
    return ranSince(before);
  };
  const DAN_ID = "972501234567@c.us";
  const YAEL_ID = "972509999999@c.us";
  const BOARD_ID = "120363111111@g.us";
  const ACME_ID = "120363222222@g.us";

  await page.locator('#side [aria-label="Menu"]').click();
  await page.locator('#menus li[data-waai="settings"]').waitFor({ timeout: 3000 });
  check((await page.locator('#menus li[data-waai="summary"]').count()) === 0, "the ⋮ menu no longer has AI summary: it is in Personal Settings");
  await page.evaluate(() => (document.getElementById("menus").innerHTML = ""));
  await settings.bringToFront();
  await settings.locator('input[name="sumTarget"][value="group"]').check();
  await settings.locator("#sumState", { hasText: /no group called Summaries/i }).waitFor({ timeout: 5000 });
  check(await settings.locator("#sumCreate").isVisible(), "no summaries group yet: Personal Settings says so and offers to create it");
  check(await settings.locator('input[name="sumTarget"][value="me"]').count() === 1, "…and offers to send it to himself instead");
  await settings.locator("#sumCreate").click();
  await settings.waitForFunction(() => document.getElementById("sumCreate").hidden, null, { timeout: 5000 });
  let st = await fakeState();
  const SUMS_ID = st.created[0]?.id;
  check(st.created[0]?.name === "Summaries" && savedSettings().summary.groupId === SUMS_ID && /^Your WhatsApp summaries\./.test(st.descriptions.at(-1)?.text ?? ""), `Create the group makes it, with its description (${JSON.stringify(st.created)} ${JSON.stringify(st.descriptions)})`);
  await settings.locator("#sumOn").check();
  await settings.locator("#sumCount").fill("2");
  await settings.locator("#sumTimes input").nth(0).fill("08:00");
  await settings.locator("#sumTimes input").nth(1).fill("18:00");
  for (let i = 0; i < 50 && JSON.stringify(savedSettings().summary.times) !== "[480,1080]"; i++) await page.waitForTimeout(100);
  check(savedSettings().summary.enabled === true && JSON.stringify(savedSettings().summary.times) === "[480,1080]" && savedSettings().summary.target === "group", `Personal Settings saves 2 times a day (${JSON.stringify(savedSettings().summary)})`);
  await page.bringToFront();

  // unread: Yael 2 (a person), Board 2 (one mentions him), Acme IR only marked unread
  await page.evaluate(
    ({ YAEL_ID, BOARD_ID, ACME_ID }) => {
      const f = window.__fakeWa;
      const t = Math.floor(Date.now() / 1000);
      f.addMsg(YAEL_ID, { body: "hi", t: t - 300, senderName: "Yael" });
      f.addMsg(YAEL_ID, { body: "are you coming tonight?", t: t - 200, senderName: "Yael" });
      f.addMsg(YAEL_ID, { body: "bring wine", t: t - 100, senderName: "Yael" });
      f.Chat.get(YAEL_ID).unreadCount = 2;
      f.addMsg(BOARD_ID, { body: "budget is final", t: t - 150, author: "972501234567@c.us", senderName: "Dan" });
      f.addMsg(BOARD_ID, { body: "@Alex Stone can you send the deck?", t: t - 50, author: "972501234567@c.us", senderName: "Dan", mentions: [f.ME] });
      f.Chat.get(BOARD_ID).unreadCount = 2;
      f.Chat.get(ACME_ID).unreadCount = -1;
      window.__opened = [];
      window.__onOpen = (c) => window.__opened.push(c);
    },
    { YAEL_ID, BOARD_ID, ACME_ID },
  );
  let run = await summarizeNow();
  st = await fakeState();
  let sent = st.sent.filter((x) => x.chatId === SUMS_ID).at(-1)?.text ?? "";
  check(
    /^\*WhatsApp summary · \d\d:\d\d, /.test(sent) &&
      sent.includes("*People*") &&
      sent.includes("• *Yael* (2) – Summary: bring wine") &&
      sent.includes("wa.me/972509999999") &&
      sent.includes("*Groups*") &&
      sent.includes("• *Board* (2) – For you: @Alex Stone can you send the deck?") &&
      sent.includes("Still unread from earlier: Acme IR") &&
      run.chats === 2 &&
      !run.error,
    `Summarize now sends one summary into the Summaries group (${JSON.stringify(sent)} ${JSON.stringify(run)} ${await status()})`,
  );
  check(JSON.stringify(st.unread) === JSON.stringify([SUMS_ID]) && (await page.evaluate(() => window.__opened.length)) === 0, `no chat is opened; only the Summaries group is marked unread (${JSON.stringify(st.unread)})`);
  await page.evaluate(() => (window.__onOpen = null));
  check(/AI summary of 2 chats sent/.test(await status()), `the status line says it was sent (${await status()})`);

  // nothing new since: nothing sent (bookmarks)
  n = st.sent.length;
  run = await summarizeNow();
  check((await fakeState()).sent.length === n && run.chats === 0 && !run.error, `nothing new → nothing sent (${JSON.stringify(run)})`);

  // a scheduled run right after another PC's summary: nothing sent
  await page.evaluate(
    ({ YAEL_ID, SUMS_ID }) => {
      const f = window.__fakeWa;
      f.addMsg(YAEL_ID, { body: "still there?", senderName: "Yael" });
      f.Chat.get(YAEL_ID).unreadCount = 1;
      f.addMsg(SUMS_ID, { body: "*WhatsApp summary · 13:00, Mon 21 Dec*\n…", fromMe: true });
    },
    { YAEL_ID, SUMS_ID },
  );
  n = (await fakeState()).sent.length;
  let before = lastRunAt();
  await app.evaluate(() => globalThis.__waaiSummary.start());
  run = await ranSince(before);
  check((await fakeState()).sent.length === n && run.error === "Sent from another PC", `a scheduled run right after another PC's summary does nothing (${run.error})`);

  // someone added to the Summaries group: nothing sent, Last summary says why
  await page.evaluate(({ SUMS_ID }) => window.__fakeWa.addMember(SUMS_ID, "972501234567@c.us"), { SUMS_ID });
  await page.evaluate(({ SUMS_ID }) => window.__fakeWa.addMsg(SUMS_ID, { body: "old", t: Math.floor(Date.now() / 1000) - 3600, author: "972501234567@c.us" }), { SUMS_ID });
  n = (await fakeState()).sent.length;
  run = await summarizeNow();
  check((await fakeState()).sent.length === n && /someone else/i.test(run.error ?? ""), `someone else in the Summaries group: nothing is sent (${run.error})`);
  await page.evaluate(({ SUMS_ID }) => window.__fakeWa.removeMember(SUMS_ID, "972501234567@c.us"), { SUMS_ID });

  // Personal Settings › AI, Archive and AI assistant, against the fake WhatsApp's in-page data
  await settings.bringToFront();
  const provs = await settings.locator("#provider option").evaluateAll((os) => os.map((o) => o.value));
  check(["gemini", "claude", "openai", "xai", "cli", "codex"].every((p) => provs.includes(p)), `Settings offers Gemini, Claude, OpenAI, xAI, the Claude CLI and the Codex CLI (${provs})`);
  await settings.locator("#provider").selectOption("codex");
  await settings.waitForFunction(() => document.getElementById("keyRow").hidden && !document.getElementById("codexBox").hidden && document.getElementById("cliBox").hidden);
  await settings.locator("#codexState", { hasText: /Found|isn't on this PC/ }).waitFor({ timeout: 15000 });
  check((await settings.locator("#model option").first().textContent()) === "Codex's own default", `the Codex CLI needs no API key: the key row hides, where it is or how to get it shows (${(await settings.locator("#codexState").textContent()).replace(/:.*codex\.exe/i, ": …codex.exe")})`);
  await settings.locator("#provider").selectOption("cli");
  await settings.waitForFunction(() => document.getElementById("keyRow").hidden && !document.getElementById("cliBox").hidden);
  await settings.locator("#cliState", { hasText: /Found|isn't on this PC/ }).waitFor({ timeout: 15000 });
  check(true, `the Claude CLI needs no API key: the key row hides, its install steps or where it is show (${await settings.locator("#cliState").textContent()})`);
  check((await settings.locator("#cliCmd").textContent()) === "irm https://claude.ai/install.ps1 | iex", "…with the line to paste into PowerShell");
  await settings.locator('#model option[value="haiku"]').waitFor({ state: "attached", timeout: 5000 });
  check(true, "…and its models listed as soon as it is chosen");
  await settings.locator("#provider").selectOption("gemini");
  // the AI search button with no assistant yet: Personal Settings, at the AI assistant
  await page.bringToFront();
  const order2 = await page.evaluate(() => [...document.querySelectorAll("#waai-bar [data-act]")].filter((b) => !b.hidden).map((b) => b.dataset.act));
  check(order2.indexOf("aisearch") === order2.indexOf("ai") + 1, `the AI search button sits right after {AI} in the chat's top bar (${order2.join(", ")})`);
  await page.locator('#waai-bar [data-act="aisearch"]').click();
  await settings.waitForFunction(() => document.getElementById("assistant").classList.contains("flash"), null, { timeout: 5000 });
  check(true, "the AI search button, nothing set up yet: opens Personal Settings at the AI assistant");
  // opened fresh at the section (as a closed Settings window is): it jumps there once only
  await settings.goto(settings.url().split("#")[0] + "#assistant");
  await settings.waitForFunction(() => window.scrollY > 0, null, { timeout: 5000 });
  await settings.evaluate(() => window.scrollTo(0, 0));
  await settings.waitForTimeout(6000);
  check((await settings.evaluate(() => window.scrollY)) === 0, "…once: scrolled back up, it stays where he put it");
  await settings.bringToFront();
  await settings.locator("#assistantOn").check();
  await settings.locator("#searchOffNote").waitFor({ state: "visible", timeout: 3000 });
  check(true, "AI search off: the assistant suggests turning it on");
  await settings.locator("#turnOnSearch").click();
  await settings.locator("#archiveState", { hasText: /messages in \d+ chats/ }).waitFor({ timeout: 20000 });
  check(savedSettings().archive.enabled && (await settings.locator("#searchOffNote").isHidden()), `Turn on AI search: it reads what WhatsApp Web holds (${await settings.locator("#archiveState").textContent()})`);
  check(/Background reading works/.test(await settings.locator("#readingState").textContent()), "Settings says background reading works");
  check(!(await settings.locator("#archivePhone").isChecked()) && (await settings.locator("#archivePhone").isEnabled()) && (await settings.locator("#phoneNote").isHidden()), "\"Get older messages from your phone\" is off by default, with no note");
  await settings.waitForTimeout(1500);
  check(((await fakeState()).phoneRequests ?? 0) === 0, "…so the phone isn't asked");
  check((await settings.locator("#archiveQuarters").inputValue()) === "4" && (await settings.locator("#archiveQuarters option").allTextContents()).join(",") === "2,4,6,8,10,12", "…going back 4 quarters unless he picks another even number up to 12");
  await settings.locator("#archiveQuarters").selectOption("6");
  await settings.waitForTimeout(400);
  check(savedSettings().archive.phoneQuarters === 6 && !(await settings.locator("#archivePhone").isChecked()), "…picking 6 is saved (and doesn't tick the box)");
  await settings.locator("#archivePhone").check();
  await settings.locator("#phoneNote").waitFor({ state: "visible", timeout: 3000 });
  check(/notifications/.test(await settings.locator("#phoneNote").textContent()) && savedSettings().archive.phone === true, `ticked: a note suggests turning off WhatsApp's phone notifications and keeping the phone on (${await settings.locator("#phoneNote").textContent()})`);
  await settings.locator("#historyState", { hasText: "with older messages from your phone" }).waitFor({ timeout: 60000 }).catch(() => {});
  const phoneAsked = (await fakeState()).phoneRequests ?? 0;
  check(phoneAsked >= 2 && /with older messages from your phone/.test(await settings.locator("#historyState").textContent()), `…then each chat's older messages from the phone, until it has nothing older (${phoneAsked} requests: ${await settings.locator("#historyState").textContent()})`);
  await settings.locator("#archivePhone").uncheck();
  await settings.waitForTimeout(400);
  check(savedSettings().archive.phone === false && (await settings.locator("#phoneNote").isHidden()), "…and can be turned off (saved; the note goes)");
  await settings.locator("#archivePhone").check();
  await settings.waitForTimeout(400);
  check(savedSettings().archive.phone === true, "…and on again");
  await settings.locator("#assistantName").fill("Edith");
  await settings.locator("#createAssistant").click();
  await settings.locator("#assistantState", { hasText: "Answering in the group Edith." }).waitFor({ timeout: 15000 });
  const made = await fakeState();
  const EDITH = savedSettings().assistant.groupId;
  check(made.created.some((c) => c.name === "Edith" && c.id === EDITH) && made.descriptions.some((d) => d.chatId === EDITH && /can only answer when your computer is on and connected/.test(d.text)), `Create the group: the group Edith, only him in it, with its description (${JSON.stringify(made.descriptions.at(-1))})`);
  n = (await fakeState()).sent.length;
  await page.evaluate(({ EDITH }) => window.__fakeWa.incoming(EDITH, "remember the gate code is 4321", { fromMe: true }), { EDITH });
  await page.waitForFunction((n) => window.__fakeWa.state.sent.length > n, n, { timeout: 20000 });
  const answer = (await fakeState()).sent.at(-1);
  check(answer.chatId === EDITH && !/[{}]/.test(answer.text) && answer.text !== "remember the gate code is 4321", `a question in Edith is answered there (${JSON.stringify(answer.text)})`);
  check((await fakeState()).typing.length > 0, "…with the typing indicator while it works");
  await page.waitForTimeout(500);
  await settings.locator("#openMemory").click();
  await settings.locator("#memoryDlg[open] #memoryView li", { hasText: "4321" }).waitFor({ timeout: 8000 });
  check(/You asked me to remember/.test(await settings.locator("#memoryView").textContent()), "…and Open its memory shows it, under You asked me to remember");
  await settings.screenshot({ path: path.join(out, "7-memory.png") });
  await settings.locator("#memoryEditBtn").click();
  const md = await settings.locator("#memoryEdit").inputValue();
  await settings.locator("#memoryEdit").fill(md.replace(/^- .*4321.*$/m, "").replace("## About me", "## About me\n\nMy wife is Dana."));
  await settings.locator("#memorySave").click();
  await settings.locator("#memoryView p", { hasText: "My wife is Dana." }).waitFor({ timeout: 3000 });
  check(!/4321/.test(await settings.locator("#memoryView").textContent()), "Edit and Save: a note removed and his own words added");
  await settings.locator("#memoryClose").click();

  // the AI search button with the assistant set up: opens its group
  await page.bringToFront();
  await page.evaluate(() => window.__addChat("Edith"));
  await page.locator('#waai-bar [data-act="aisearch"]').click();
  await page.waitForFunction(() => window.__current === "Edith", null, { timeout: 5000 });
  check((await fakeState()).opened.includes(EDITH), "the AI search button opens the assistant's group");
  await settings.bringToFront();

  // searching the archive: a question finds a message read in the background
  await page.evaluate(({ YAEL_ID }) => window.__fakeWa.incoming(YAEL_ID, "the dinner is at Mashya on Thursday", { senderName: "Yael" }), { YAEL_ID });
  await page.waitForTimeout(500);
  n = (await fakeState()).sent.length;
  const e0 = (await fakeState()).edited.length;
  await page.evaluate(({ EDITH }) => window.__fakeWa.incoming(EDITH, "what did Yael say about dinner", { fromMe: true }), { EDITH });
  await page.waitForFunction((n) => window.__fakeWa.state.sent.length > n, n, { timeout: 20000 });
  const thinking = (await fakeState()).sent.at(-1);
  check(/^\*Edith:\* • • •$/u.test(thinking.text) && thinking.chatId === EDITH, `a thinking line at once (${JSON.stringify(thinking.text)})`);
  await page.waitForFunction((e0) => window.__fakeWa.state.edited.length > e0, e0, { timeout: 20000 });
  const found = (await fakeState()).edited.at(-1).text;
  check(/^\*Edith:\* _Found: /.test(found) && !/\(Edith,/.test(found), `…which becomes the answer: the assistant finds a message in the archive, not in its own group (${JSON.stringify(found)})`);

  // in its group, its answers are drawn like received ones: on the left, white; his own stay on the right
  await page.evaluate(() => {
    window.__openChat("Edith");
    window.__fromPhone("what's on tomorrow?");
    window.__fromPhone("Edith: Found: the dinner is at Mashya on Thursday");
  });
  const styled = () => page.waitForFunction(() => [...document.querySelectorAll("#main [data-id]")].slice(-1).some((r) => r.querySelector("[data-waai-received]")), null, { timeout: 15000 }).catch(() => {});
  await styled();
  const sides = await page.evaluate(() => {
    const main = document.querySelector("#main").getBoundingClientRect();
    const mid = main.left + main.width / 2;
    return [...document.querySelectorAll("#main [data-id]")].slice(-2).map((r) => {
      const b = r.querySelector(".bubble-out, .bubble-in").getBoundingClientRect();
      return { left: b.left + b.width / 2 < mid, bg: getComputedStyle(r.querySelector(".bubble-out, .bubble-in")).backgroundColor };
    });
  });
  check(!sides[0].left && sides[1].left && sides[1].bg === "rgb(255, 255, 255)", `…and in its group its answers show on the left, white; his questions stay on the right (${JSON.stringify(sides)})`);
  // an edited answer is drawn anew by WhatsApp: it goes on the left again
  await page.evaluate(() => {
    const row = [...document.querySelectorAll("#main [data-id]")].at(-1);
    row.innerHTML = row.innerHTML.replace(/ data-waai-[a-z]+="[^"]*"/g, "").replace(/ style="[^"]*"/g, "");
  });
  await styled();
  const redrawn = await page.evaluate(() => {
    const main = document.querySelector("#main").getBoundingClientRect();
    const b = [...document.querySelectorAll("#main [data-id]")].at(-1).querySelector(".bubble-out, .bubble-in").getBoundingClientRect();
    return b.left + b.width / 2 < main.left + main.width / 2;
  });
  check(redrawn, "…and an answer WhatsApp draws anew (an edit) goes on the left again");
  // in another chat nothing of it is left
  await page.evaluate(() => window.__openChat("Dan Amir"));
  await page.waitForTimeout(800);
  check(await page.evaluate(() => !document.querySelector("#main [data-waai-set], #main [data-waai-received]")), "…and in other chats none of it is left");

  // WhatsApp's own send broken: the summary goes out on screen, in the Summaries group only
  await page.evaluate(() => window.__addChat("Summaries"));
  await page.evaluate(({ YAEL_ID, SUMS_ID }) => {
    const f = window.__fakeWa;
    f.addMsg(YAEL_ID, { body: "are we still on for Friday", senderName: "Yael" });
    f.Chat.get(YAEL_ID).unreadCount = 1;
    // a message of his after the other PC's summary, so this run isn't taken for a repeat
    f.addMsg(SUMS_ID, { body: "ok", fromMe: true });
    f.breakSend();
  }, { YAEL_ID, SUMS_ID });
  n = (await fakeState()).sent.length;
  run = await summarizeNow();
  const onScreen = await page.evaluate(() => window.__chatTexts("Summaries"));
  check(!run.error && run.chats > 0 && (await fakeState()).sent.length === n && onScreen.some((t) => /WhatsApp summary/.test(t)), `its own send broken: the summary is sent on screen into Summaries (${JSON.stringify(run)} ${onScreen.length})`);
  check(await page.evaluate(() => window.__current === "Summaries"), "…in the Summaries chat, checked open before sending");
  await page.evaluate(() => window.__fakeWa.fixSend());

  // WhatsApp renames a field: reading heals itself from the marker message
  await page.evaluate(() => window.__fakeWa.renameField("body", "text2"));
  await page.evaluate(({ YAEL_ID }) => {
    window.__fakeWa.addMsg(YAEL_ID, { body: "one more thing", senderName: "Yael" });
    window.__fakeWa.Chat.get(YAEL_ID).unreadCount = 1;
  }, { YAEL_ID });
  run = await summarizeNow();
  const marker = (await fakeState()).sent.find((x) => /Checking WhatsApp's format \(automatic\)/.test(x.text));
  check(!!marker && marker.chatId === EDITH, `a WhatsApp change: the marker goes into the assistant's group (${JSON.stringify(marker)})`);
  check(!run.error && run.chats > 0 && JSON.parse(readFileSync(path.join(userData, "reading-map.json"), "utf8")).msg.body[0] === "text2", `…the new map is found, checked and stored, and the summary goes out (${JSON.stringify(run)})`);
  check((await fakeState()).revoked.length > 0, "…and the marker is deleted afterwards");

  await settings.setViewportSize({ width: 720, height: 1400 });
  await settings.screenshot({ path: path.join(out, "6-settings.png"), fullPage: true });
  // Updates: the stand-in release (the fake server plays GitHub) is offered, skipped, offered again by hand,
  // downloaded and checked; in this run no installer is ever started
  check((await settings.locator("#updateState").textContent()) === "Not checked yet." && (await settings.locator("#updateInstall").isHidden()) && savedSettings().update.auto, "Updates: checked once a week unless turned off; nothing is offered before a check");
  await settings.locator("#updateCheck").click();
  await settings.locator("#updateState", { hasText: "WhatsApp Edith 99.0.0 is available" }).waitFor({ timeout: 5000 });
  const notes = await settings.locator("#updateNotes").textContent();
  check(/stand-in release/.test(notes) && !notes.includes("**"), `Check for updates: a newer release is offered with its notes (${notes})`);
  check((await settings.locator("#updateInstall").isVisible()) && (await settings.locator("#updateLater").isVisible()) && (await settings.locator("#updateSkip").isVisible()), "…with Download and install, Later and Skip this version");
  await settings.screenshot({ path: path.join(out, "7-update.png"), fullPage: true });
  await settings.locator("#updateSkip").click();
  await settings.locator("#updateState", { hasText: "Last checked" }).waitFor({ timeout: 5000 });
  check(savedSettings().update.skipped === "99.0.0" && (await settings.locator("#updateInstall").isHidden()), "Skip this version puts it away and remembers the version");
  await settings.locator("#updateCheck").click();
  await settings.locator("#updateState", { hasText: "WhatsApp Edith 99.0.0 is available" }).waitFor({ timeout: 5000 });
  await settings.locator("#updateInstall").click();
  await settings.locator("#updateState", { hasText: "Installing version 99.0.0" }).waitFor({ timeout: 10000 });
  const installer = path.join(await app.evaluate(({ app }) => app.getPath("temp")), "whatsapp-edith-update", "WhatsApp-Edith-Setup-99.0.0.exe");
  check(existsSync(installer) && /stand-in/.test(readFileSync(installer, "utf8")), "Download and install: the installer is downloaded and matches the size and SHA-256 listed for it");
  rmSync(path.dirname(installer), { recursive: true, force: true });

  // Delete the archive: confirmed, with what it does and doesn't do
  await settings.locator("#deleteArchive").click();
  check(await settings.locator("#confirmDelete").evaluate((d) => d.open && /can't be undone/.test(d.textContent)), "Delete what AI search kept asks first, and says it can't be undone");
  await settings.locator("#confirmDeleteBtn").click();
  await settings.locator("#archiveState", { hasText: "Off." }).waitFor({ timeout: 5000 });
  check(!savedSettings().archive.enabled, "…and then deletes it and turns it off");

  // last (Playwright keeps waiting for a navigation that is refused): a link or file dropped on Personal
  // Settings must not load in it (the page would get Settings' own access)
  const urls = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.webContents.getURL()).filter((u) => u.includes("settings.html") || u.includes("other.html")));
  const urlsBefore = await urls();
  void settings.evaluate(() => { location.href = "file:///C:/nowhere/other.html"; }).catch(() => {});
  await new Promise((r) => setTimeout(r, 1200));
  const urlsAfter = await urls();
  check(urlsBefore.length === 1 && JSON.stringify(urlsAfter) === JSON.stringify(urlsBefore), `Personal Settings can't be navigated away to another page (${urlsAfter.map((u) => u.split("/").pop()).join(", ")})`);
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
