// The Settings window: every change saves at once (no OK button), like WhatsApp's own settings.

import { LANGUAGES } from "../shared/languages";

type Provider = "gemini" | "claude" | "openai" | "xai" | "cli" | "codex";
interface SummaryView { enabled: boolean; times: number[]; line: string; target: "group" | "assistant" | "me"; groupName: string; assistantName: string; groupProblem: string; canCreate: boolean }
interface View {
  settings: {
    ai: { provider: Provider; model: string; recommended: Record<Provider, string>; myLanguage: string; theirLanguage: string; myName: string; myGender: string };
    calendar: { timeZone: string; workDays: number[]; workStart: number; workEnd: number; meetingMinutes: number; gapMinutes: number };
    files: { folders: string[] };
    app: { closeToTray: boolean; startAtLogin: boolean };
    notifications: { blockGroups: boolean; allowPinnedGroups: boolean; allowMentions: boolean; blockPersonal: boolean; allowPinnedPersonal: boolean; always: string[] };
    google: { email: string; gmail?: boolean };
    archive: { enabled: boolean; phone: boolean; phoneQuarters: number };
    update: { auto: boolean; checkedAt: number; skipped: string };
    assistant: { enabled: boolean; name: string; groupId: string };
  };
  archive: { messages: number; chats: number; since: number | null; typical: number | null; size: number; progress: { done: number; total: number; failed: string[]; finishedAt: number; phone?: { layer: number; layers: number; back: number; done: number; total: number; left?: number; finishedAt: number; waiting?: { why: "phone" | "whatsapp"; until: number } | null } }; healedAt: number | null } | null;
  archiveProblem: string;
  reading: "ok" | "update" | "waiting";
  assistantStatus: string;
  sleep: string | null;
  keys: Record<Provider, boolean>;
  googleClient: boolean;
  googleOwnClient: boolean;
  googleSignedIn: boolean;
  providers: Record<Provider, { label: string; defaultModel: string }>;
  version: string;
  update: { phase: "idle" | "checking" | "available" | "downloading" | "installing"; version: string; notes: string; got: number; size: number; error: string; latest: boolean };
  dataFolder: string;
}
type R<T> = { ok: true; value: T } | { ok: false; error: string };
interface Api {
  get(): Promise<R<View>>;
  set(patch: unknown): Promise<R<View>>;
  setKey(p: Provider, key: string): Promise<R<View>>;
  testAi(p: Provider, model: string, key: string): Promise<R<string>>;
  listModels(p: Provider, key: string): Promise<R<{ models: { id: string; label: string }[]; recommended: string | null }>>;
  importGoogleClient(): Promise<R<View>>;
  importGoogleClientText(text: string): Promise<R<View>>;
  openGoogleStep(n: number): Promise<R<boolean>>;
  googleSignIn(): Promise<R<View>>;
  googleSignOut(): Promise<R<View>>;
  addFolder(): Promise<R<View>>;
  cliStatus(): Promise<R<{ path: string | null; version: string }>>;
  codexStatus(): Promise<R<{ path: string | null; version: string }>>;
  copyCliCmd(): Promise<R<boolean>>;
  openCliGuide(): Promise<R<boolean>>;
  deleteArchive(): Promise<R<View>>;
  phoneContinue(): Promise<R<View>>;
  createAssistant(): Promise<R<View>>;
  memory(): Promise<R<string>>;
  saveMemory(md: string): Promise<R<string>>;
  updateCheck(): Promise<R<View>>;
  updateInstall(): Promise<R<View>>;
  updateLater(): Promise<R<View>>;
  updateSkip(): Promise<R<View>>;
  summary(): Promise<R<SummaryView>>;
  saveSummary(enabled: boolean, times: number[], target: string, groupName: string): Promise<R<SummaryView>>;
  summarizeNow(): Promise<R<boolean>>;
  createSummaryGroup(name: string): Promise<R<SummaryView>>;
  onGoto(fn: (section: string) => void): void;
  onSummaryDone(fn: (o: { sent: boolean; chats: number; error?: string }) => void): void;
}
const api = (window as unknown as { settingsApi: Api }).settingsApi;

const $ = <T extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as T;
let view: View;

let toastTimer = 0;
function toast(msg: string, error = false) {
  const t = $("toast");
  t.textContent = msg;
  t.className = `show${error ? " error" : ""}`;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (t.className = ""), error ? 6000 : 1800);
}

async function run(p: Promise<R<View>>, done?: string) {
  const r = await p;
  if (!r.ok) return toast(r.error, true);
  view = r.value;
  render();
  if (done) toast(done);
}

const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const mins = (s: string) => {
  const [h, m] = s.split(":").map(Number);
  return h * 60 + (m || 0);
};

function render() {
  const s = view.settings;
  $("version").textContent = `Version ${view.version}`;
  renderUpdate();
  $<HTMLSelectElement>("provider").value = s.ai.provider;
  const prov = view.providers[s.ai.provider];
  const cli = s.ai.provider === "cli";
  const codex = s.ai.provider === "codex";
  $("cliBox").hidden = !cli;
  $("codexBox").hidden = !codex;
  $("keyRow").hidden = cli || codex;
  $("keyState").hidden = cli || codex;
  $("modelNote").textContent = codex
    ? "Codex uses its own default model for your ChatGPT account."
    : cli
    ? 'Leave it on "Recommended" to use the CLI\'s own default, or pick one.'
    : view.keys[s.ai.provider]
      ? `The list comes from ${prov.label}: the models your key can use. "Recommended" follows the newest fast one.`
      : `Save your ${prov.label} key and the list fills in from ${prov.label} (it only shows the models your key can use).`;
  $("keyState").textContent = view.keys[s.ai.provider] ? `A ${prov.label} key is saved.` : `No ${prov.label} key saved yet.`;
  $("key").placeholder = view.keys[s.ai.provider] ? "•••••••• (saved — type a new one to replace it)" : "Paste your API key";
  renderModels();
  fillLanguages("myLanguage", s.ai.myLanguage);
  fillLanguages("theirLanguage", s.ai.theirLanguage);
  $("myName").value = s.ai.myName;
  $<HTMLSelectElement>("myGender").value = s.ai.myGender;

  $("googleState").textContent = !view.googleSignedIn
    ? "Not signed in."
    : s.google.gmail
      ? `Signed in as ${s.google.email}. Calendar, contacts and Gmail.`
      : `Signed in as ${s.google.email}. Calendar and contacts; Gmail isn't allowed yet: sign in again and allow it.`;
  $<HTMLButtonElement>("googleSignOut").hidden = !view.googleSignedIn;
  // no client file (the installer for other people): the guide, and nothing to sign in with yet
  $("googleGuide").hidden = view.googleClient;
  $<HTMLButtonElement>("googleSignIn").hidden = !view.googleClient;
  $<HTMLButtonElement>("importGoogle").hidden = !view.googleClient;
  if (!view.googleClient) $("googleState").textContent = "";
  $("googleNote").textContent = !view.googleClient
    ? ""
    : view.googleOwnClient && !view.googleSignedIn
      ? "Google opens in your browser and says it hasn't verified this app: it is your own project, so choose Continue, then tick calendar, contacts and Gmail. WhatsApp Edith gets read-only access."
      : "Google opens in your browser; WhatsApp Edith gets read-only access to your calendar, contacts and Gmail.";
  $<HTMLButtonElement>("googleSignIn").textContent = view.googleSignedIn ? "Sign in again" : "Sign in with Google";

  $("timeZone").value = s.calendar.timeZone;
  $("meetingMinutes").value = String(s.calendar.meetingMinutes);
  $("gapMinutes").value = String(s.calendar.gapMinutes);
  $("workStart").value = hhmm(s.calendar.workStart);
  $("workEnd").value = hhmm(s.calendar.workEnd);
  const days = $("workDays");
  days.querySelectorAll("label").forEach((l) => l.remove());
  ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].forEach((d, i) => {
    const l = document.createElement("label");
    const c = document.createElement("input");
    c.type = "checkbox";
    c.checked = s.calendar.workDays.includes(i);
    c.addEventListener("change", () => {
      const set = new Set(view.settings.calendar.workDays);
      if (c.checked) set.add(i);
      else set.delete(i);
      void run(api.set({ calendar: { workDays: [...set].sort() } }));
    });
    l.append(c, ` ${d}`);
    days.append(l);
  });

  const ul = $("folders");
  ul.replaceChildren(
    ...s.files.folders.map((f) => {
      const li = document.createElement("li");
      const code = document.createElement("code");
      code.textContent = f;
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = "Remove";
      b.addEventListener("click", () => void run(api.set({ files: { folders: view.settings.files.folders.filter((x) => x !== f) } })));
      li.append(code, b);
      return li;
    }),
  );
  if (!s.files.folders.length) ul.innerHTML = '<li class="muted">No folders — {send the … picture} won\'t find anything.</li>';

  const n = s.notifications;
  const check = (id: string, on: boolean, enabled = true) => {
    const c = $<HTMLInputElement>(id);
    c.checked = on;
    c.disabled = !enabled;
    c.closest("label")?.classList.toggle("off", !enabled);
  };
  check("blockGroups", n.blockGroups);
  check("allowPinnedGroups", n.allowPinnedGroups, n.blockGroups);
  check("allowMentions", n.allowMentions, n.blockGroups);
  check("blockPersonal", n.blockPersonal);
  check("allowPinnedPersonal", n.allowPinnedPersonal, n.blockPersonal);
  const always = $("always");
  always.replaceChildren(
    ...n.always.map((c) => {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = "Remove";
      b.addEventListener("click", () => void run(api.set({ notifications: { always: view.settings.notifications.always.filter((x) => x !== c) } })));
      li.append(c, b);
      return li;
    }),
  );
  if (!n.always.length) always.innerHTML = '<li class="muted">None yet.</li>';

  renderArchive();
  renderAssistant();

  $<HTMLInputElement>("closeToTray").checked = s.app.closeToTray;
  $<HTMLInputElement>("startAtLogin").checked = s.app.startAtLogin;
  $("dataFolder").textContent = view.dataFolder;
}

const num = (n: number) => n.toLocaleString("en-US");
const month = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
const clockAt = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const day = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

/** 1,536 → "1.5 KB" */
const bytes = (n: number) => (n < 1024 ? `${n} bytes` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`);

let updateTimer = 0;
/** Updates: what the last check found, the version on offer with its notes, and how far a download is. */
function renderUpdate() {
  const u = view.update;
  const s = view.settings.update;
  const auto = $<HTMLInputElement>("updateAuto");
  if (document.activeElement !== auto) auto.checked = s.auto;
  const offered = !!u.version && u.phase !== "checking";
  $("updateState").textContent =
    u.phase === "checking"
      ? "Checking for a new version…"
      : u.phase === "installing"
        ? `Installing version ${u.version}: WhatsApp Edith closes now and opens again when it is done.`
        : offered
          ? `WhatsApp Edith ${u.version} is available. You have ${view.version}.`
          : u.latest
            ? `You have the latest version (${view.version}), checked ${day(s.checkedAt)}.`
            : s.checkedAt
              ? `Last checked ${day(s.checkedAt)}.`
              : "Not checked yet.";
  $("updateError").hidden = !u.error;
  $("updateError").textContent = u.error;
  // the release's notes, as plain text (GitHub's bold, code and link marks taken off)
  const notes = $("updateNotes");
  notes.hidden = !offered || !u.notes.trim();
  const plain = u.notes.replace(/\*\*|`/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
  if (notes.dataset.for !== u.version) {
    notes.replaceChildren(...(offered ? renderMarkdown(plain) : []));
    notes.dataset.for = u.version;
  }
  const install = $<HTMLButtonElement>("updateInstall");
  const loading = u.phase === "downloading";
  install.hidden = !(u.phase === "available" || loading);
  install.disabled = loading;
  install.textContent = loading ? `Downloading… ${u.size ? Math.floor((100 * u.got) / u.size) : 0}%` : "Download and install";
  $("updateLater").hidden = $("updateSkip").hidden = u.phase !== "available";
  const check = $<HTMLButtonElement>("updateCheck");
  check.hidden = loading || u.phase === "installing";
  check.disabled = u.phase === "checking";
  check.textContent = u.phase === "checking" ? "Checking…" : "Check for updates";
  // while something is under way: asked again soon, so the page follows it
  clearTimeout(updateTimer);
  if (u.phase === "checking" || loading)
    updateTimer = window.setTimeout(() => {
      void api.get().then((r) => {
        if (!r.ok) return;
        view = r.value;
        renderUpdate();
      });
    }, 700);
}

function renderArchive() {
  const s = view.settings;
  const a = view.archive;
  $<HTMLInputElement>("archiveOn").checked = s.archive.enabled;
  const phoneBox = $<HTMLInputElement>("archivePhone");
  phoneBox.checked = s.archive.phone;
  phoneBox.disabled = !s.archive.enabled;
  const quarters = $<HTMLSelectElement>("archiveQuarters");
  if (document.activeElement !== quarters) quarters.value = String(s.archive.phoneQuarters);
  quarters.disabled = !s.archive.enabled;
  phoneBox.closest("label")!.classList.toggle("off", !s.archive.enabled);
  // while it is on and not yet done: what it needs from him
  $("phoneNote").hidden = !(s.archive.enabled && s.archive.phone) || !!a?.progress.phone?.finishedAt || !!a?.progress.phone?.left;
  // (left: it ended with chats the phone didn't answer for, to be asked again at the next start)
  let state = "Off.";
  if (a) state = a.messages ? `${num(a.messages)} messages in ${num(a.chats)} chats${a.typical ?? a.since ? `, going back to around ${month(a.typical ?? a.since!)}` : ""}.` : "On. Nothing kept yet.";
  // its size on disk
  $("archiveSize").hidden = !a;
  if (a) $("archiveSize").textContent = `Size on this PC: ${bytes(a.size)}.`;
  // reading the history WhatsApp Web holds, once: how far it has got
  $("historyBox").hidden = !a;
  if (a) {
    const p = a.progress;
    const reading = p.total > 0 && p.done < p.total;
    // then older messages from his phone, busiest chats first
    const ph = p.phone ?? { layer: 0, layers: 0, back: 0, done: 0, total: 0, finishedAt: 0 };
    // it went through every chat, but the phone didn't answer for some: not still going
    const left = !reading && !!p.finishedAt && !ph.finishedAt && s.archive.phone ? ph.left ?? 0 : 0;
    const fetching = !reading && !!p.finishedAt && !ph.finishedAt && ph.layers > 0 && s.archive.phone && !left;
    // going back three months at a time across all chats: each layer an equal part of the bar
    const overall = fetching ? (ph.layer + (ph.total ? Math.min(ph.done, ph.total) / ph.total : 1)) / ph.layers : 0;
    const pct = (d: number, t: number) => Math.floor((100 * d) / t);
    const bar = $<HTMLProgressElement>("historyBar");
    bar.hidden = !reading && !fetching;
    bar.value = reading ? p.done / p.total : fetching ? overall : 1;
    let h = reading
      ? `Reading the history WhatsApp Web holds: ${num(p.done)} of ${num(p.total)} chats (${pct(p.done, p.total)}%)…`
      : fetching
        ? `Getting older messages from your phone, three months at a time: going back to ${month(ph.back)}, chat ${num(Math.min(ph.done + 1, ph.total))} of ${num(ph.total)} · ${Math.floor(100 * overall)}% overall… Your phone needs to be awake and WhatsApp online.`
        : left
          ? `All chats are in, with older messages from your phone back to ${month(ph.back)}, except ${left === 1 ? "1 chat" : `${num(left)} chats`} your phone didn't answer for: asked again the next time WhatsApp Edith starts. New messages are added as they come.`
          : ph.finishedAt
          ? `All chats are in, with older messages from your phone (${s.archive.phoneQuarters} quarters back), fetched by ${day(ph.finishedAt)}.${ph.left ? ` Your phone didn't answer for ${ph.left === 1 ? "1 chat" : `${num(ph.left)} chats`}: ${ph.left === 1 ? "it was" : "they were"} left as ${ph.left === 1 ? "it is" : "they are"}.` : ""} New messages are added as they come.`
          : p.finishedAt && !s.archive.phone
            ? `All chats are in: the history WhatsApp Web held was read on ${day(p.finishedAt)}. Getting older messages from your phone is off${ph.layers ? `: it had gone back to ${month(ph.back)}` : ""}; tick the box to carry on from there. New messages are added as they come.`
          : p.finishedAt
            ? `All chats are in: the history WhatsApp Web held was read on ${day(p.finishedAt)}. Older messages from your phone come next. New messages are added as they come.`
            : "The history WhatsApp Web holds is read once WhatsApp has loaded.";
    if (p.failed.length) h += ` Couldn't read ${p.failed.slice(0, 5).join(", ")}${p.failed.length > 5 ? ` and ${num(p.failed.length - 5)} more` : ""}: tried again at the next start.`;
    $("historyState").textContent = h;
    // waiting: for the phone, or for WhatsApp's own pause; Continue asks again now either way
    const w = fetching ? ph.waiting : null;
    $("phoneWait").hidden = !w;
    $("phoneContinue").hidden = !w;
    if (w)
      $("phoneWaitText").textContent =
        w.why === "phone"
          ? `Waiting: your phone didn't answer the last few chats (is it awake, with WhatsApp open?). Trying again at ${clockAt(w.until)}.`
          : `Waiting: WhatsApp has paused asking your phone after 10 requests it didn't answer. It starts again around ${clockAt(w.until)}, or press Continue to ask now (with WhatsApp open on your phone).`;
    $("historyState").className = `small${p.failed.length ? " warn" : ""}`;
  }
  if (!a && view.archiveProblem) state = view.archiveProblem;
  $("archiveState").textContent = state;
  $("archiveState").className = `small${!a && view.archiveProblem ? " warn" : ""}`;
  const reading = $("readingState");
  reading.className = `small${view.reading === "update" ? " warn" : ""}`;
  reading.textContent =
    view.reading === "ok"
      ? `Background reading works.${a?.healedAt ? ` Fixed itself after a WhatsApp update on ${day(a.healedAt)}.` : ""}`
      : view.reading === "update"
        ? "Background reading needs an update: WhatsApp changed and WhatsApp Edith couldn't work out the new format. Reading is paused."
        : "Background reading starts once WhatsApp has loaded.";
  $<HTMLButtonElement>("deleteArchive").disabled = !a && !view.archiveProblem;
  $("deleteArchive").title = a ? "" : "Not now: AI search is off";
}

function renderAssistant() {
  const s = view.settings.assistant;
  $<HTMLInputElement>("assistantOn").checked = s.enabled;
  if (document.activeElement !== $("assistantName")) $("assistantName").value = s.name;
  $("assistantState").textContent = view.assistantStatus;
  $("searchOffNote").hidden = !s.enabled || view.settings.archive.enabled;
  const sleep = $("sleepWarning");
  sleep.hidden = !(s.enabled && view.sleep);
  sleep.textContent = view.sleep ?? "";
}

// ---- the assistant's memory: a markdown page, shown in a dialog ----

let memoryText = "";

/** Markdown → elements (headings, bullets, paragraphs), text only: nothing in it can run. */
function renderMarkdown(md: string): Node[] {
  const out: Node[] = [];
  let list: HTMLUListElement | null = null;
  let para: string[] = [];
  const flush = () => {
    if (para.length) {
      const p = document.createElement("p");
      p.textContent = para.join(" ");
      out.push(p);
    }
    para = [];
  };
  const el = (tag: string, text: string) => {
    const e = document.createElement(tag);
    e.textContent = text;
    return e;
  };
  for (const raw of md.replace(/\r/g, "").split("\n")) {
    const line = raw.trim();
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    const li = /^[-*]\s+(.*)$/.exec(line);
    if (h || !li) list = null;
    if (h) {
      flush();
      // the page's own title is the dialog's title already
      if (h[1].length > 1) out.push(el("h2", h[2]));
    } else if (li) {
      flush();
      if (!list) out.push((list = document.createElement("ul")));
      list.append(el("li", li[1]));
    } else if (!line) flush();
    else para.push(line);
  }
  flush();
  // an empty part says so
  for (let i = 0; i < out.length; i++) {
    const n = out[i] as HTMLElement;
    if (n.tagName === "H2" && (i + 1 === out.length || (out[i + 1] as HTMLElement).tagName === "H2")) {
      const e = el("p", "Nothing yet.");
      e.className = "empty";
      out.splice(i + 1, 0, e);
    }
  }
  return out;
}

function memoryMode(editing: boolean) {
  $("memoryView").hidden = editing;
  $("memoryEdit").hidden = !editing;
  $("memoryHelp").hidden = !editing;
  $("memoryEditBtn").hidden = editing;
  $("memoryClose").hidden = editing;
  $("memorySave").hidden = !editing;
  $("memoryCancel").hidden = !editing;
}

async function openMemory() {
  const r = await api.memory();
  if (!r.ok) return toast(r.error, true);
  memoryText = r.value;
  $("memoryTitle").textContent = `What ${view.settings.assistant.name || "the assistant"} remembers`;
  $("memoryView").replaceChildren(...renderMarkdown(memoryText));
  memoryMode(false);
  $<HTMLDialogElement>("memoryDlg").showModal();
}

// ---- AI summary ----

let summary: SummaryView | null = null;
const parseHhmm = (s: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null;
};

function timeInputs(times: number[]) {
  $("sumTimes").replaceChildren(
    ...times.map((t, i) => {
      const box = document.createElement("input");
      box.type = "time";
      box.value = hhmm(t);
      box.required = true;
      box.setAttribute("aria-label", `Summary time ${i + 1}`);
      box.addEventListener("change", () => void saveSummary());
      return box;
    }),
  );
}

function renderSummary() {
  const v = summary;
  if (!v) return;
  $<HTMLInputElement>("sumOn").checked = v.enabled;
  if (document.activeElement !== $("sumCount")) $("sumCount").value = String(v.times.length);
  if (!$("sumTimes").contains(document.activeElement)) timeInputs(v.times);
  for (const r of document.querySelectorAll<HTMLInputElement>('input[name="sumTarget"]')) r.checked = r.value === v.target;
  const asst = document.querySelector<HTMLInputElement>('input[name="sumTarget"][value="assistant"]')!;
  asst.disabled = !v.assistantName;
  $("sumAssistantLabel").textContent = v.assistantName ? `Your AI assistant's group (${v.assistantName})` : "Your AI assistant's group (not set up yet)";
  if (document.activeElement !== $("sumGroup")) $("sumGroup").value = v.groupName;
  $<HTMLButtonElement>("sumCreate").hidden = !(v.target === "group" && v.canCreate);
  $("sumState").textContent = v.groupProblem;
  $("sumState").className = `small${v.groupProblem ? " warn" : ""}`;
  $("sumLast").textContent = `Last summary: ${v.line}`;
}

async function loadSummary() {
  const r = await api.summary();
  if (!r.ok) return;
  summary = r.value;
  renderSummary();
}

async function saveSummary() {
  const times = [...$("sumTimes").querySelectorAll<HTMLInputElement>("input")].map((i) => parseHhmm(i.value) ?? -1);
  if (times.some((t) => t < 0)) return toast("Fill in every time.", true);
  const target = document.querySelector<HTMLInputElement>('input[name="sumTarget"]:checked')?.value ?? "me";
  const r = await api.saveSummary($<HTMLInputElement>("sumOn").checked, times, target, $("sumGroup").value.trim());
  if (!r.ok) return toast(r.error, true);
  summary = r.value;
  renderSummary();
  toast(r.value.enabled ? `AI summary: ${r.value.times.map(hhmm).join(", ")} every day` : "AI summary is off");
}

/** Opened from the AI search button: straight to what still needs setting up. */
function goto(section: string) {
  const el = document.getElementById(section);
  if (!el) return;
  el.scrollIntoView({ block: "start" });
  el.classList.add("flash");
  setTimeout(() => el.classList.remove("flash"), 1600);
  const first = section === "ai" ? $("provider") : section === "assistant" ? (view.settings.assistant.enabled ? $("assistantName") : $("assistantOn")) : null;
  first?.focus();
}

/** A language pick-list, with the saved value kept even if it isn't in the list. */
function fillLanguages(id: string, value: string) {
  const sel = $<HTMLSelectElement>(id);
  const names = LANGUAGES.map((l) => l.name);
  if (value && !names.includes(value)) names.push(value);
  if (sel.options.length !== names.length) {
    sel.replaceChildren(
      ...names.map((n) => {
        const o = document.createElement("option");
        o.value = n;
        o.textContent = n;
        return o;
      }),
    );
  }
  sel.value = value;
}

let models: { id: string; label: string }[] = [];

function renderModels() {
  const s = view.settings.ai;
  const rec = s.recommended[s.provider] || view.providers[s.provider].defaultModel;
  const sel = $<HTMLSelectElement>("model");
  const opts: [string, string][] = [["", rec ? `Recommended — ${rec}` : s.provider === "codex" ? "Codex's own default" : "Recommended"], ...models.map((m): [string, string] => [m.id, m.label && m.label !== m.id ? `${m.label} (${m.id})` : m.id])];
  if (s.model && !models.some((m) => m.id === s.model)) opts.push([s.model, s.model]);
  sel.replaceChildren(
    ...opts.map(([v, t]) => {
      const o = document.createElement("option");
      o.value = v;
      o.textContent = t;
      return o;
    }),
  );
  sel.value = s.model;
}

/** The CLI's state, for its install steps. */
async function loadCli() {
  if (view.settings.ai.provider !== "cli") return;
  $("cliState").textContent = "Looking for the Claude CLI…";
  const r = await api.cliStatus();
  const found = r.ok && r.value.path;
  $("cliSteps").hidden = !!found;
  $("cliState").className = `small${found ? "" : " warn"}`;
  $("cliState").textContent = found
    ? `Found${r.value.version ? ` (version ${r.value.version})` : ""}: ${r.value.path}. Press Test to check it's signed in; if not, open PowerShell, type claude and sign in.`
    : "The Claude CLI isn't on this PC yet. To install it:";
}

/** Codex's state, for its install steps. */
async function loadCodex() {
  if (view.settings.ai.provider !== "codex") return;
  $("codexState").textContent = "Looking for the Codex CLI…";
  const r = await api.codexStatus();
  const found = r.ok && r.value.path;
  $("codexSteps").hidden = !!found;
  $("codexState").className = `small${found ? "" : " warn"}`;
  $("codexState").textContent = found
    ? `Found${r.value.version ? ` (version ${r.value.version})` : ""}: ${r.value.path}. Press Test to check it's signed in; if not, open the ChatGPT desktop app and sign in.`
    : "The Codex CLI isn't on this PC yet. To get it:";
}

/** The models this key can use, from the provider (when a key is saved); the CLI's own names. */
async function loadModels() {
  models = [];
  void loadCli();
  void loadCodex();
  const r = await api.listModels(view.settings.ai.provider, "");
  if (r.ok) models = r.value.models;
  const v = await api.get();
  if (v.ok) view = v.value;
  render();
}

function onChange(id: string, patch: (v: string, el: HTMLInputElement) => unknown) {
  $(id).addEventListener("change", (e) => {
    const el = e.target as HTMLInputElement;
    void run(api.set(patch(el.value, el)), "Saved");
  });
}

async function init() {
  const r = await api.get();
  if (!r.ok) return toast(r.error, true);
  view = r.value;
  render();
  void loadModels();

  // the list for the chosen provider fills in as soon as it is saved
  $("provider").addEventListener("change", async (e) => {
    await run(api.set({ ai: { provider: (e.target as HTMLSelectElement).value, model: "" } }), "Saved");
    await loadModels();
  });
  $("copyCli").addEventListener("click", async () => {
    await api.copyCliCmd();
    const b = $<HTMLButtonElement>("copyCli");
    b.textContent = "Copied";
    setTimeout(() => (b.textContent = "Copy"), 2000);
  });
  $("cliGuide").addEventListener("click", (e) => {
    e.preventDefault();
    void api.openCliGuide();
  });
  onChange("model", (v) => ({ ai: { model: v.trim() } }));
  onChange("myLanguage", (v) => ({ ai: { myLanguage: v } }));
  onChange("theirLanguage", (v) => ({ ai: { theirLanguage: v } }));
  onChange("myName", (v) => ({ ai: { myName: v.trim() } }));
  onChange("myGender", (v) => ({ ai: { myGender: v } }));
  onChange("timeZone", (v) => ({ calendar: { timeZone: v.trim() || "Asia/Jerusalem" } }));
  onChange("meetingMinutes", (v) => ({ calendar: { meetingMinutes: Math.max(5, Number(v) || 45) } }));
  onChange("gapMinutes", (v) => ({ calendar: { gapMinutes: Math.max(0, Number(v) || 0) } }));
  onChange("workStart", (v) => ({ calendar: { workStart: mins(v) } }));
  onChange("workEnd", (v) => ({ calendar: { workEnd: mins(v) } }));
  onChange("closeToTray", (_v, el) => ({ app: { closeToTray: el.checked } }));
  onChange("startAtLogin", (_v, el) => ({ app: { startAtLogin: el.checked } }));
  onChange("updateAuto", (_v, el) => ({ update: { auto: el.checked } }));
  $("updateCheck").addEventListener("click", () => {
    view.update = { ...view.update, phase: "checking", error: "" };
    renderUpdate();
    void run(api.updateCheck());
  });
  $("updateInstall").addEventListener("click", () => void run(api.updateInstall()));
  $("updateLater").addEventListener("click", () => void run(api.updateLater()));
  $("updateSkip").addEventListener("click", () => void run(api.updateSkip(), "Skipped"));
  for (const id of ["blockGroups", "allowPinnedGroups", "allowMentions", "blockPersonal", "allowPinnedPersonal"]) {
    onChange(id, (_v, el) => ({ notifications: { [id]: el.checked } }));
  }
  const addAlways = () => {
    const name = $("alwaysName").value.trim();
    if (!name) return;
    const always = view.settings.notifications.always.filter((c) => c.toLowerCase() !== name.toLowerCase());
    $("alwaysName").value = "";
    void run(api.set({ notifications: { always: [...always, name] } }), "Saved");
  };
  $("addAlways").addEventListener("click", addAlways);
  $("alwaysName").addEventListener("keydown", (e) => e.key === "Enter" && addAlways());
  // "Always notify" can also be set from WhatsApp's chat list while this window is open
  window.addEventListener("focus", () => void run(api.get()));

  $("saveKey").addEventListener("click", async () => {
    const key = $("key").value.trim();
    if (!key) return toast("Paste the key first.", true);
    await run(api.setKey(view.settings.ai.provider, key), "Key saved");
    $("key").value = "";
    await loadModels();
  });
  $("test").addEventListener("click", async () => {
    const out = $("testResult");
    out.className = "result";
    out.textContent = "Testing…";
    const r = await api.testAi(view.settings.ai.provider, $("model").value, $("key").value);
    out.className = `result ${r.ok ? "ok" : "error"}`;
    out.textContent = r.ok ? `✓ ${r.value}` : r.error;
    if (r.ok) await loadModels();
  });
  $("importGoogle").addEventListener("click", () => void run(api.importGoogleClient()));
  // the Set up Google guide: each step's page, a tick once it was opened, and the file by button or by drop
  for (const b of document.querySelectorAll<HTMLButtonElement>("#googleGuide button[data-step]")) {
    b.addEventListener("click", async () => {
      const r = await api.openGoogleStep(Number(b.dataset.step));
      if (!r.ok) return toast(r.error, true);
      b.closest("li")?.classList.add("done");
    });
  }
  $("googleChoose").addEventListener("click", () => void run(api.importGoogleClient()));
  const drop = $("googleDrop");
  for (const type of ["dragenter", "dragover"]) {
    drop.addEventListener(type, (e) => {
      e.preventDefault();
      drop.classList.add("over");
    });
  }
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", async (e) => {
    e.preventDefault();
    drop.classList.remove("over");
    const file = (e as DragEvent).dataTransfer?.files[0];
    if (!file) return;
    if (file.size > 65_536) return toast("That isn't a Google client file. Use the JSON downloaded when you created the Desktop app client.", true);
    await run(api.importGoogleClientText(await file.text()), "Client file added. Now sign in with Google.");
  });
  $("googleSignIn").addEventListener("click", async () => {
    const btn = $<HTMLButtonElement>("googleSignIn");
    btn.disabled = true;
    $("googleState").textContent = view.googleClient ? "Finish signing in in your browser…" : "Pick the Google client file…";
    await run(api.googleSignIn(), "Signed in to Google");
    btn.disabled = false;
    render();
  });
  $("googleSignOut").addEventListener("click", () => void run(api.googleSignOut(), "Signed out"));
  $("addFolder").addEventListener("click", () => void run(api.addFolder()));

  void loadSummary();
  // opened from the AI search button: jump to the section once, then forget it
  if (location.hash) {
    goto(location.hash.slice(1));
    history.replaceState(null, "", location.pathname);
  }
  api.onGoto(goto);
  onChange("archiveOn", (_v, el) => ({ archive: { enabled: el.checked } }));
  onChange("archivePhone", (_v, el) => ({ archive: { phone: el.checked } }));
  $<HTMLSelectElement>("archiveQuarters").addEventListener("change", (e) => void run(api.set({ archive: { phoneQuarters: Number((e.target as HTMLSelectElement).value) } }), "Saved"));
  $("phoneContinue").addEventListener("click", () => void run(api.phoneContinue(), "Asking your phone again"));
  onChange("assistantOn", (_v, el) => ({ assistant: { enabled: el.checked } }));
  $("turnOnSearch").addEventListener("click", () => void run(api.set({ archive: { enabled: true } }), "AI search is on"));
  $("openMemory").addEventListener("click", () => void openMemory());
  $("memoryEditBtn").addEventListener("click", () => {
    $<HTMLTextAreaElement>("memoryEdit").value = memoryText;
    memoryMode(true);
    $("memoryEdit").focus();
  });
  $("memoryCancel").addEventListener("click", () => memoryMode(false));
  $("memoryClose").addEventListener("click", () => $<HTMLDialogElement>("memoryDlg").close());
  $("memorySave").addEventListener("click", async () => {
    const b = $<HTMLButtonElement>("memorySave");
    b.disabled = true;
    b.textContent = "Saving…";
    const r = await api.saveMemory($<HTMLTextAreaElement>("memoryEdit").value);
    b.disabled = false;
    b.textContent = "Save";
    if (!r.ok) return toast(r.error, true);
    memoryText = r.value;
    $("memoryView").replaceChildren(...renderMarkdown(memoryText));
    memoryMode(false);
    toast("Saved");
  });

  // AI summary
  $("sumOn").addEventListener("change", () => void saveSummary());
  $("sumCount").addEventListener("input", () => {
    const n = Number($("sumCount").value);
    if (!Number.isInteger(n) || n < 1 || n > 8) return;
    const t = [...$("sumTimes").querySelectorAll<HTMLInputElement>("input")].map((i) => parseHhmm(i.value)).filter((x): x is number => x !== null).slice(0, n);
    while (t.length < n) {
      let next = ((t.at(-1) ?? 420) + 60) % 1440;
      while (t.includes(next)) next = (next + 60) % 1440;
      t.push(next);
    }
    timeInputs(t);
    void saveSummary();
  });
  for (const r of document.querySelectorAll<HTMLInputElement>('input[name="sumTarget"]')) r.addEventListener("change", () => void saveSummary());
  $("sumGroup").addEventListener("change", () => {
    if (/[{}]/.test($("sumGroup").value)) return toast("Choose a name without { or }.", true);
    void saveSummary();
  });
  $("sumCreate").addEventListener("click", async () => {
    const b = $<HTMLButtonElement>("sumCreate");
    b.disabled = true;
    b.textContent = "Creating…";
    const r = await api.createSummaryGroup($("sumGroup").value.trim());
    b.disabled = false;
    b.textContent = "Create the group";
    if (!r.ok) return toast(r.error, true);
    summary = r.value;
    renderSummary();
    toast(r.value.groupProblem || `The group ${r.value.groupName} is ready in WhatsApp`, !!r.value.groupProblem);
  });
  $("sumNow").addEventListener("click", async () => {
    const r = await api.summarizeNow();
    if (!r.ok) return toast(r.error, true);
    const b = $<HTMLButtonElement>("sumNow");
    b.disabled = true;
    b.textContent = "Summarizing…";
  });
  api.onSummaryDone((o) => {
    const b = $<HTMLButtonElement>("sumNow");
    b.disabled = false;
    b.textContent = "Summarize now";
    const n = `${o.chats} ${o.chats === 1 ? "chat" : "chats"}`;
    if (o.sent) toast(`AI summary of ${n} sent`);
    else if (!o.error) toast("Nothing unread: no summary sent");
    else if (o.error !== "Sent from another PC") toast(`The summary wasn't sent: ${o.error}`, true);
    void loadSummary();
  });
  $("assistantName").addEventListener("change", () => {
    const name = $("assistantName").value.trim();
    if (/[{}]/.test(name)) return toast("Choose a name without { or }.", true);
    void run(api.set({ assistant: { name, groupId: "", descSet: "" } }), "Saved");
  });
  $("createAssistant").addEventListener("click", async () => {
    const b = $<HTMLButtonElement>("createAssistant");
    const name = $("assistantName").value.trim();
    if (!name) return toast("Give the assistant a name first.", true);
    if (name !== view.settings.assistant.name) await run(api.set({ assistant: { name, groupId: "", descSet: "" } }));
    b.disabled = true;
    b.textContent = "Creating…";
    await run(api.createAssistant(), `The group ${name} is ready in WhatsApp`);
    void loadSummary();
    b.disabled = false;
    b.textContent = "Create the group";
  });
  const dlg = $<HTMLDialogElement>("confirmDelete");
  $("deleteArchive").addEventListener("click", () => dlg.showModal());
  $("cancelDelete").addEventListener("click", () => dlg.close());
  $("confirmDeleteBtn").addEventListener("click", async () => {
    dlg.close();
    await run(api.deleteArchive(), "Deleted: AI search is off");
  });
  // the archive's progress and the assistant's status change while the window is open
  setInterval(() => {
    if (document.hidden || $<HTMLDialogElement>("memoryDlg").open) return;
    void api.get().then((r) => {
      if (!r.ok) return;
      view = r.value;
      renderArchive();
      renderAssistant();
      renderUpdate();
    });
    void loadSummary();
  }, 5000);
}

void init();
