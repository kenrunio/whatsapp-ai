// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";

import { screenSend } from "../src/preload/screensend";

/** A chat list and an open-chat panel; clicking a row opens it (a group's top bar has "Group video call"). */
function page(rows: { name: string; group: boolean }[]) {
  document.body.innerHTML = `<div id="pane-side">${rows.map((r, i) => `<div role="row" data-i="${i}"><span title="${r.name}">${r.name}</span></div>`).join("")}</div>
  <div id="main"><header><div><span dir="auto" title="Dan Amir">Dan Amir</span></div><div id="icons"></div></header>
  <div role="application"></div>
  <footer><div contenteditable="true" data-lexical-editor="true"><p><br></p></div><button aria-label="Send"></button></footer></div>`;
  const sent: string[] = [];
  document.getElementById("pane-side")!.addEventListener("click", (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('[role="row"]')!;
    const r = rows[Number(row.dataset.i)];
    document.querySelector("#main header")!.innerHTML = `<div><span dir="auto" title="${r.name}">${r.name}</span></div><div id="icons"><button aria-label="${r.group ? "Group video call" : "Video call"}"></button></div>`;
  });
  document.querySelector('[aria-label="Send"]')!.addEventListener("click", () => {
    const box = document.querySelector<HTMLElement>("[contenteditable]")!;
    sent.push(box.textContent ?? "");
    document.querySelector('[role="application"]')!.insertAdjacentHTML("beforeend", `<div data-id="true_x_${sent.length}"><div class="message-out"><div class="copyable-text" data-pre-plain-text="[10:00, 21/12/2026] Alex: "><span class="selectable-text copyable-text"><span>${box.textContent}</span></span></div></div></div>`);
    box.innerHTML = "<p><br></p>";
  });
  return sent;
}

describe("sending on screen (WhatsApp's own send broken)", () => {
  beforeEach(() => (document.body.innerHTML = ""));
  it("two chats with the group's name: nothing is sent", async () => {
    const sent = page([{ name: "Edith", group: false }, { name: "Edith", group: true }]);
    expect(await screenSend("Edith", "hello")).toBe(false);
    expect(sent).toEqual([]);
  });
  it("a person, not a group, with that name: nothing is sent", async () => {
    const sent = page([{ name: "Edith", group: false }]);
    expect(await screenSend("Edith", "hello")).toBe(false);
    expect(sent).toEqual([]);
  });
});
