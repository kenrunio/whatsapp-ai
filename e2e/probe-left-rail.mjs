// Read-only: the shape of WhatsApp Web's left rail (Chats, Status, …, Meta AI, Settings), for placing a button
// in it (quit WhatsApp Edith first; npm run build). Prints tag names, attribute names, aria-labels and titles
// of the rail only: no chat names, numbers, pictures or text. Nothing is clicked, sent or changed.
//   node e2e/probe-left-rail.mjs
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
  await page.waitForTimeout(6000);
  out = await page.evaluate(() => {
    const KEEP = ["aria-label", "title", "role", "data-tab", "data-icon", "data-navbar-item", "data-navbar-item-index", "data-navbar-item-selected", "aria-pressed", "aria-selected", "aria-disabled", "tabindex", "type", "viewBox", "width", "height"];
    const skel = (el, depth = 0) => {
      if (depth > 9) return "…";
      const attrs = [...el.attributes].map((a) => (KEEP.includes(a.name) ? `${a.name}="${a.value.slice(0, 40)}"` : a.name === "class" ? `class(${a.value.split(/\s+/).length})` : a.name === "src" || a.name === "style" || a.name === "d" ? a.name : a.name)).join(" ");
      const kids = [...el.children];
      const own = el.tagName.toLowerCase() === "path" ? "" : kids.map((k) => skel(k, depth + 1)).join("");
      return `\n${"  ".repeat(depth)}<${el.tagName.toLowerCase()}${attrs ? " " + attrs : ""}>${own}`;
    };
    const meta = [...document.querySelectorAll("[aria-label], [title]")].filter((e) => /meta ai/i.test(e.getAttribute("aria-label") || e.getAttribute("title") || ""));
    const r = { metaCount: meta.length, labels: [] };
    let rail = meta[0];
    // up to the element that holds the other rail buttons too
    while (rail && rail.parentElement && rail.querySelectorAll("button, [role=button]").length < 4) rail = rail.parentElement;
    r.rail = rail ? skel(rail) : "not found";
    r.railTag = rail ? `${rail.tagName} in ${rail.parentElement?.tagName}` : "";
    r.labels = rail ? [...rail.querySelectorAll("[aria-label]")].map((e) => `${e.tagName.toLowerCase()}:${e.getAttribute("aria-label").replace(/\d+/g, "#").slice(0, 30)}`) : [];
    const b = meta[0]?.closest("button, [role=button]") ?? meta[0];
    if (b) { const cs = getComputedStyle(b); const rect = b.getBoundingClientRect(); r.metaBox = { w: Math.round(rect.width), h: Math.round(rect.height), x: Math.round(rect.x), y: Math.round(rect.y), display: cs.display, radius: cs.borderRadius, color: cs.color }; }
    return r;
  });
} catch (e) {
  out.error = String(e);
}
console.log(JSON.stringify(out, null, 1).replace(/\\n/g, "\n"));
await app.close();
