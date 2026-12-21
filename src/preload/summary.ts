// AI summary, in the page: the dialog only (the chat's ⋮ menu › AI summary) — on/off, the times, where
// it goes, Summarize now. The run itself reads in the background and sends from the main process
// (src/main/summary-run.ts); its outcome comes back here for the status line.
// Design: docs/superpowers/specs/2026-12-21-background-reading-design.md §5.

import { CH, Result, SummaryOutcome, SummaryView } from "../shared/ipc";
import { hhmm, parseHhmm, validateTimes } from "../shared/summary";

type Call = <T>(channel: string, ...args: unknown[]) => Promise<Result<T>>;
type Kind = "info" | "ok" | "error" | "busy";

export interface SummaryDeps {
  call: Call;
  showStatus: (msg: string, kind: Kind) => void;
}

/** outcomes that aren't failures */
const QUIET = new Set(["Sent from another PC"]);

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const dark = () => document.body.classList.contains("dark") || document.documentElement.classList.contains("dark");

export function setupSummary(d: SummaryDeps) {
  let dialog: HTMLElement | null = null;

  function closeDialog() {
    dialog?.remove();
    dialog = null;
    document.removeEventListener("mousedown", outside, true);
  }

  function outside(e: MouseEvent) {
    if (dialog && !dialog.contains(e.target as Node)) closeDialog();
  }

  function timeInputs(times: number[]) {
    return times.map((t) => `<input type="time" name="time" value="${hhmm(t)}" required>`).join("");
  }

  async function openDialog() {
    closeDialog();
    const r = await d.call<SummaryView>(CH.sumGet);
    if (!r.ok) return d.showStatus(r.error, "error");
    const v = r.value;
    const el = document.createElement("div");
    el.className = `waai waai-conv waai-summary${dark() ? " waai-dark" : ""}`;
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", "AI summary");
    const assistant = v.assistantName
      ? `<label class="waai-conv-check"><input type="radio" name="target" value="assistant"${v.target === "assistant" ? " checked" : ""}> The assistant's group (${esc(v.assistantName)})</label>`
      : "";
    el.innerHTML = `<div class="waai-conv-title">AI summary</div>
      <div class="waai-conv-note">Sends you a summary of your unread chats. Nothing is opened or marked as read.</div>
      <label class="waai-conv-check"><input type="checkbox" name="enabled"${v.enabled ? " checked" : ""}> Send me a summary</label>
      <label>Times a day<input type="number" name="count" min="1" max="8" value="${v.times.length}"></label>
      <div class="waai-summary-at"><span>At (this PC's time)</span><div class="waai-summary-times">${timeInputs(v.times)}</div></div>
      <div class="waai-summary-to"><span>Send to</span>
        <label class="waai-conv-check"><input type="radio" name="target" value="group"${v.target === "group" || !v.assistantName ? " checked" : ""}> A group with only you: <input type="text" name="group" value="${esc(v.groupName)}" maxlength="100" aria-label="The group's name"></label>
        ${assistant}
      </div>
      <div class="waai-conv-note waai-summary-group" role="status">${esc(v.groupProblem)}${v.canCreate ? ' <button type="button" data-act="create">Create the group</button>' : ""}</div>
      <div class="waai-conv-note">Last summary: ${esc(v.line)}</div>
      <div class="waai-conv-note waai-conv-error" role="alert"></div>
      <div class="waai-conv-buttons"><button type="button" data-act="now">Summarize now</button><span class="waai-summary-gap"></span><button type="button" data-act="cancel">Cancel</button><button type="button" data-act="save" class="waai-conv-primary">Save</button></div>`;
    const q = <T extends HTMLElement>(s: string) => el.querySelector<T>(s)!;
    const error = (msg: string) => (q(".waai-conv-error").textContent = msg);
    const times = () => [...el.querySelectorAll<HTMLInputElement>('[name="time"]')].map((i) => parseHhmm(i.value) ?? -1);
    const target = () => el.querySelector<HTMLInputElement>('[name="target"]:checked')?.value ?? "group";
    const groupName = () => q<HTMLInputElement>('[name="group"]').value.trim();
    q<HTMLInputElement>('[name="count"]').addEventListener("input", (e) => {
      const n = Number((e.target as HTMLInputElement).value);
      if (!Number.isInteger(n) || n < 1 || n > 8) return;
      const t = times().filter((x) => x >= 0).slice(0, n);
      while (t.length < n) {
        let next = ((t.at(-1) ?? 420) + 60) % 1440;
        while (t.includes(next)) next = (next + 60) % 1440;
        t.push(next);
      }
      q(".waai-summary-times").innerHTML = timeInputs(t);
    });
    q('[data-act="cancel"]').addEventListener("click", closeDialog);
    q('[data-act="save"]').addEventListener("click", async () => {
      const t = times();
      const bad = validateTimes(t);
      if (bad) return error(bad);
      const s = await d.call<SummaryView>(CH.sumSave, q<HTMLInputElement>('[name="enabled"]').checked, t, target(), groupName());
      if (!s.ok) return error(s.error);
      closeDialog();
      d.showStatus(s.value.enabled ? `AI summary: ${s.value.times.map(hhmm).join(", ")} every day.` : "AI summary is off.", "ok");
    });
    el.querySelector('[data-act="create"]')?.addEventListener("click", async (e) => {
      const b = e.currentTarget as HTMLButtonElement;
      b.disabled = true;
      const s = await d.call<SummaryView>(CH.sumCreateGroup, groupName());
      b.disabled = false;
      if (!s.ok) return error(s.error);
      q(".waai-summary-group").textContent = s.value.groupProblem || `Created the group ${s.value.groupName}.`;
    });
    q('[data-act="now"]').addEventListener("click", async () => {
      const s = await d.call<boolean>(CH.sumNow);
      if (!s.ok) return error(s.error);
      closeDialog();
      d.showStatus("AI summary: reading your unread chats…", "busy");
    });
    el.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeDialog();
      }
    });
    document.body.append(el);
    dialog = el;
    document.addEventListener("mousedown", outside, true);
    q<HTMLInputElement>('[name="enabled"]').focus();
  }

  /** A run ended (main → page). */
  function done(o: SummaryOutcome) {
    const n = `${o.chats} ${o.chats === 1 ? "chat" : "chats"}`;
    if (o.error && !QUIET.has(o.error)) d.showStatus(`AI summary: ${o.error}`, "error");
    else if (o.sent) d.showStatus(`AI summary of ${n} sent.`, "ok");
    else if (!o.error) d.showStatus("AI summary: nothing unread, nothing sent.", "info");
    else d.showStatus("", "info");
  }

  return { openDialog: () => void openDialog(), done };
}
