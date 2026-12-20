// Checks what the AI summary relies on against the REAL, signed-in WhatsApp Web, using the installed
// app's profile (%APPDATA%\WhatsApp AI — quit WhatsApp AI first). Prints only yes/no answers, counts
// and id shapes — never message text, chat names or numbers. It opens only chats that are already
// read, so nothing becomes read; with --open-unread it also opens the first unread chat to look for
// WhatsApp's "N unread messages" line, then marks that chat unread again (its sender may get blue ticks).
//   npm run build && node e2e/probe-summary.mjs [--open-unread]
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import electronPath from "electron";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const openUnread = process.argv.includes("--open-unread");
const app = await electron.launch({ executablePath: electronPath, args: ["."], cwd: root, env: { ...process.env, WA_AI_USER_DATA: path.join(process.env.APPDATA, "WhatsApp AI") } });
const page = await app.firstWindow();
const out = {};
const LIST = '#pane-side [role="listitem"], #pane-side [role="row"], [aria-label="Chat list"] [role="listitem"], [aria-label="Chat list"] [role="row"]';
const label = (li) => li.evaluate((e) => {
  const walk = (n) => [...n.childNodes].map((c) => (c.nodeType === 3 ? c.textContent : c instanceof HTMLElement ? walk(c) : "")).join("");
  return walk(e).trim();
});
try {
  await page.waitForSelector('#pane-side, [aria-label="Chat list"]', { timeout: 60_000 });
  await page.waitForTimeout(3000);
  Object.assign(
    out,
    await page.evaluate((LIST) => {
      const rows = [...document.querySelectorAll(LIST)];
      const labels = (r) => [...r.querySelectorAll("[aria-label]")].map((e) => e.getAttribute("aria-label") ?? "");
      const side = document.getElementById("side") ?? document.body;
      const chips = [...side.querySelectorAll('[role="tab"], button')].filter((b) => !b.closest('[role="row"], [role="listitem"]')).map((b) => (b.textContent ?? "").trim()).filter((t) => t.length < 20);
      const name = (r) => (r.querySelector("span[title]")?.title ?? "").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim();
      const preview = (r) => r.querySelectorAll("span[title]")[1]?.title ?? "";
      const time = (r) => [...r.querySelectorAll("div, span")].find((e) => !e.children.length && /^(\d{1,2}:\d{2}(\s?[ap]m)?|yesterday|today|sunday|monday|tuesday|wednesday|thursday|friday|saturday|\d{1,2}[./]\d{1,2}[./]\d{2,4})$/i.test((e.textContent ?? "").trim()));
      const self = rows.find((r) => /\(you\)$/i.test(name(r)) || /message yourself/i.test(r.textContent ?? ""));
      return {
        "chips above the list": chips.join(" | ").slice(0, 80),
        "Unread chip found": chips.some((t) => /^unread\b/i.test(t)),
        "rows drawn": rows.length,
        "rows with an unread count": rows.filter((r) => labels(r).some((l) => /\d+\s+unread message/i.test(l))).length,
        "rows marked unread (no count)": rows.filter((r) => !labels(r).some((l) => /\d+\s+unread message/i.test(l)) && labels(r).some((l) => /\bunread\b/i.test(l))).length,
        "unread aria-labels seen (shapes)": [...new Set(rows.flatMap(labels).filter((l) => /unread/i.test(l)).map((l) => l.replace(/\d+/g, "N")))].join(" | "),
        "own chat row found (drawn)": !!self,
        "rows with a preview": rows.filter((r) => preview(r)).length,
        "rows with a readable time": rows.filter((r) => time(r)).length,
      };
    }, LIST),
  );
  const rows = page.locator(LIST);
  const isUnread = (i) => rows.nth(i).evaluate((r) => [...r.querySelectorAll("[aria-label]")].some((e) => /unread/i.test(e.getAttribute("aria-label") ?? "")));
  // a read row's right-click menu: is "Mark as unread" in it? (nothing is clicked)
  let readRow = -1;
  for (let i = 0; i < Math.min(15, await rows.count()); i++) if (!(await isUnread(i))) { readRow = i; break; }
  if (readRow >= 0) {
    await rows.nth(readRow).click({ button: "right" });
    await page.waitForTimeout(800);
    const items = page.locator('[role="menu"] [role="menuitem"], [role="application"] li, li[data-animate-dropdown-item]');
    const names = [];
    for (let i = 0; i < (await items.count()); i++) names.push(await label(items.nth(i)));
    out["row menu items"] = names.join(" | ").slice(0, 160);
    out["'Mark as unread' in a read row's menu"] = names.some((n) => /^mark as unread$/i.test(n));
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
  }
  // read chats: the ⋮ menu, phone numbers in ids, mentions
  const chats = [];
  for (let i = 0, seen = 0; i < Math.min(15, await rows.count()) && seen < 5; i++) {
    if (await isUnread(i)) continue;
    seen++;
    await rows.nth(i).click();
    await page.waitForSelector("#main header", { timeout: 15_000 });
    await page.waitForTimeout(1500);
    const c = await page.evaluate(() => {
      const ids = [...document.querySelectorAll("#main div[data-id]")].map((r) => r.dataset.id ?? "");
      const header = document.querySelector("#main header");
      return {
        group: [...header.querySelectorAll("button, [role=button]")].some((b) => /group/i.test(b.getAttribute("aria-label") ?? "")),
        "id shape": (ids[0] ?? "").replace(/\d/g, "N").replace(/[A-F]{4,}/g, "X").slice(0, 40),
        "phone in ids": ids.some((id) => /\d{7,15}@c\.us/.test(id)),
        "@ mentions in text": [...document.querySelectorAll("#main .selectable-text")].filter((e) => /(^|\s)@\S/.test(e.textContent ?? "")).length,
        "quoted 'You'": [...document.querySelectorAll('#main .quoted-mention, #main [aria-label*="quoted" i]')].filter((q) => /^you$/i.test(q.closest('[role="button"]')?.querySelector('span[dir="auto"]')?.textContent?.trim() ?? "")).length,
      };
    });
    const menuBtn = page.locator("#main header").locator('button, [role="button"]').filter({ has: page.locator("svg, [data-icon]") }).last();
    await menuBtn.click();
    await page.waitForTimeout(800);
    const items = page.locator('[role="menu"] [role="menuitem"], [role="application"] li, li[data-animate-dropdown-item]');
    const names = [];
    for (let j = 0; j < (await items.count()); j++) names.push((await items.nth(j).getAttribute("data-waai")) ? `[${await items.nth(j).getAttribute("data-waai")}]` : await label(items.nth(j)));
    c["⋮ menu"] = names.join(" | ").slice(0, 200);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    chats.push(c);
  }
  if (openUnread) {
    let u = -1;
    for (let i = 0; i < Math.min(15, await rows.count()); i++) if (await rows.nth(i).evaluate((r) => [...r.querySelectorAll("[aria-label]")].some((e) => /\d+\s+unread message/i.test(e.getAttribute("aria-label") ?? "")))) { u = i; break; }
    if (u >= 0) {
      await rows.nth(u).click();
      await page.waitForTimeout(2000);
      out["unread line in the opened chat"] = await page.evaluate(() => {
        const w = document.createTreeWalker(document.getElementById("main"), NodeFilter.SHOW_TEXT);
        while (w.nextNode()) if (/^\d+\s+unread messages?$/i.test((w.currentNode.textContent ?? "").trim())) return true;
        return false;
      });
      await rows.nth(u).click({ button: "right" });
      await page.waitForTimeout(800);
      const items = page.locator('[role="menu"] [role="menuitem"], [role="application"] li, li[data-animate-dropdown-item]');
      let marked = false;
      for (let j = 0; j < (await items.count()); j++) if (/^mark as unread$/i.test(await label(items.nth(j)))) { await items.nth(j).click(); marked = true; break; }
      out["marked unread again"] = marked;
    }
  }
  console.table(out);
  console.table(chats);
} finally {
  await app.close();
}
