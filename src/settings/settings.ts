// The Settings window: every change saves at once (no OK button), like WhatsApp's own settings.

import { LANGUAGES } from "../shared/languages";

type Provider = "gemini" | "claude" | "openai" | "xai" | "cli";
interface Note { id: number; text: string; kind: "asked" | "learned"; created: number }
interface View {
  settings: {
    ai: { provider: Provider; model: string; recommended: Record<Provider, string>; myLanguage: string; theirLanguage: string; myName: string; myGender: string };
    calendar: { timeZone: string; workDays: number[]; workStart: number; workEnd: number; meetingMinutes: number; gapMinutes: number };
    files: { folders: string[] };
    app: { closeToTray: boolean; startAtLogin: boolean };
    notifications: { blockGroups: boolean; allowPinnedGroups: boolean; allowMentions: boolean; blockPersonal: boolean; allowPinnedPersonal: boolean; always: string[] };
    google: { email: string };
    archive: { enabled: boolean; excluded: string[] };
    assistant: { enabled: boolean; name: string; answerHere: boolean; groupId: string };
  };
  archive: { messages: number; chats: number; since: number | null; progress: { done: number; total: number; failed: string[] }; notes: Note[]; healedAt: number | null } | null;
  archiveProblem: string;
  reading: "ok" | "update" | "waiting";
  assistantStatus: string;
  sleep: string | null;
  keys: Record<Provider, boolean>;
  googleClient: boolean;
  googleSignedIn: boolean;
  providers: Record<Provider, { label: string; defaultModel: string }>;
  version: string;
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
  googleSignIn(): Promise<R<View>>;
  googleSignOut(): Promise<R<View>>;
  addFolder(): Promise<R<View>>;
  chats(): Promise<R<{ id: string; name: string }[]>>;
  deleteArchive(): Promise<R<View>>;
  createAssistant(): Promise<R<View>>;
  removeNote(id: number): Promise<R<View>>;
  editNote(id: number, text: string): Promise<R<View>>;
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
  $<HTMLSelectElement>("provider").value = s.ai.provider;
  const prov = view.providers[s.ai.provider];
  const cli = s.ai.provider === "cli";
  $("cliNote").hidden = !cli;
  $("keyRow").hidden = cli;
  $("keyState").hidden = cli;
  $("modelNote").textContent = cli ? 'Leave it on "Recommended" to use the CLI\'s own model, or pick one.' : 'The list comes from your API key: "Recommended" follows the newest fast model it can use.';
  $("keyState").textContent = view.keys[s.ai.provider] ? `A ${prov.label} key is saved.` : `No ${prov.label} key saved yet.`;
  $("key").placeholder = view.keys[s.ai.provider] ? "•••••••• (saved — type a new one to replace it)" : "Paste your API key";
  renderModels();
  fillLanguages("myLanguage", s.ai.myLanguage);
  fillLanguages("theirLanguage", s.ai.theirLanguage);
  $("myName").value = s.ai.myName;
  $<HTMLSelectElement>("myGender").value = s.ai.myGender;

  $("googleState").textContent = view.googleSignedIn ? `Signed in as ${s.google.email}.` : "Not signed in.";
  $<HTMLButtonElement>("googleSignOut").hidden = !view.googleSignedIn;
  $("googleNote").textContent = view.googleClient
    ? "Google opens in your browser; WhatsApp AI gets read-only access to your calendar and contacts."
    : "This copy has no Google client built in: the first time, you're asked for the Google client file (the OAuth client JSON from Google Cloud — see the README). Then Google opens in your browser.";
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
const day = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
let chatNames = new Map<string, string>();

function renderArchive() {
  const s = view.settings;
  const a = view.archive;
  $<HTMLInputElement>("archiveOn").checked = s.archive.enabled;
  let state = "Off.";
  if (a) {
    const p = a.progress;
    state = a.messages ? `${num(a.messages)} messages in ${num(a.chats)} chats${a.since ? `, since ${day(a.since)}` : ""}.` : "On. Nothing kept yet.";
    if (p.total && p.done < p.total) state += ` Reading what WhatsApp Web holds: ${num(p.done)} of ${num(p.total)} chats…`;
    if (p.failed.length) state += ` Couldn't read: ${p.failed.slice(0, 5).join(", ")}${p.failed.length > 5 ? ` and ${p.failed.length - 5} more` : ""} (tried again next start).`;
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
        ? "Background reading needs an update: WhatsApp changed and WhatsApp AI couldn't work out the new format. Reading is paused."
        : "Background reading starts once WhatsApp has loaded.";
  const ul = $("excluded");
  ul.replaceChildren(
    ...s.archive.excluded.map((id) => {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = "Include again";
      b.addEventListener("click", () => void run(api.set({ archive: { excluded: view.settings.archive.excluded.filter((x) => x !== id) } }), "Saved"));
      li.append(chatNames.get(id) ?? id.replace(/@.*/, ""), b);
      return li;
    }),
  );
  if (!s.archive.excluded.length) ul.innerHTML = '<li class="muted">None: the assistant can search every chat kept.</li>';
  $<HTMLButtonElement>("deleteArchive").disabled = !a && !view.archiveProblem;
  $("deleteArchive").title = a ? "" : "Not now: the archive is off";
}

function renderAssistant() {
  const s = view.settings.assistant;
  $<HTMLInputElement>("assistantOn").checked = s.enabled;
  if (document.activeElement !== $("assistantName")) $("assistantName").value = s.name;
  $<HTMLInputElement>("answerHere").checked = s.answerHere;
  $("assistantState").textContent = view.assistantStatus;
  const sleep = $("sleepWarning");
  sleep.hidden = !(s.enabled && view.sleep);
  sleep.textContent = view.sleep ?? "";
  const ul = $("notes");
  const notes = view.archive?.notes ?? [];
  ul.replaceChildren(
    ...notes.map((n) => {
      const li = document.createElement("li");
      const text = document.createElement("span");
      text.textContent = n.text;
      const kind = document.createElement("span");
      kind.className = "note-kind";
      kind.textContent = n.kind === "asked" ? "you asked" : "it noted";
      const edit = document.createElement("button");
      edit.type = "button";
      edit.textContent = "Edit";
      edit.addEventListener("click", () => {
        const box = document.createElement("input");
        box.type = "text";
        box.className = "note-edit";
        box.value = n.text;
        box.setAttribute("aria-label", "The note");
        const save = () => void run(api.editNote(n.id, box.value), "Saved");
        box.addEventListener("keydown", (e) => {
          if (e.key === "Enter") save();
          if (e.key === "Escape") render();
        });
        const ok = document.createElement("button");
        ok.type = "button";
        ok.textContent = "Save";
        ok.addEventListener("click", save);
        li.replaceChildren(box, ok);
        box.focus();
      });
      const del = document.createElement("button");
      del.type = "button";
      del.textContent = "Forget";
      del.addEventListener("click", () => void run(api.removeNote(n.id), "Forgotten"));
      li.append(text, kind, edit, del);
      return li;
    }),
  );
  if (!notes.length) ul.innerHTML = `<li class="muted">${view.archive ? "Nothing yet. Write “remember …” in the group." : "The assistant's memory is kept in the archive: turn the archive on."}</li>`;
}

async function loadChats() {
  const r = await api.chats();
  if (!r.ok) return;
  chatNames = new Map(r.value.map((c) => [c.id, c.name]));
  const pick = $<HTMLSelectElement>("excludePick");
  const first = pick.options[0];
  pick.replaceChildren(
    first,
    ...[...r.value]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((c) => {
        const o = document.createElement("option");
        o.value = c.id;
        o.textContent = c.name;
        return o;
      }),
  );
  renderArchive();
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
  const opts: [string, string][] = [["", `Recommended — ${rec}`], ...models.map((m): [string, string] => [m.id, m.label && m.label !== m.id ? `${m.label} (${m.id})` : m.id])];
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

/** The models this key can use, from the provider (when a key is saved). */
async function loadModels() {
  models = [];
  if (view.settings.ai.provider === "cli" || !view.keys[view.settings.ai.provider]) return renderModels();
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

  onChange("provider", (v) => ({ ai: { provider: v, model: "" } }));
  $("provider").addEventListener("change", () => setTimeout(() => void loadModels(), 300));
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

  void loadChats();
  onChange("archiveOn", (_v, el) => ({ archive: { enabled: el.checked } }));
  onChange("assistantOn", (_v, el) => ({ assistant: { enabled: el.checked } }));
  onChange("answerHere", (_v, el) => ({ assistant: { answerHere: el.checked } }));
  $("assistantName").addEventListener("change", () => {
    const name = $("assistantName").value.trim();
    if (/[{}]/.test(name)) return toast("Choose a name without { or }.", true);
    void run(api.set({ assistant: { name, groupId: "", descSet: "" } }), "Saved");
  });
  $("addExcluded").addEventListener("click", () => {
    const id = $<HTMLSelectElement>("excludePick").value;
    if (!id) return toast("Choose a chat first.", true);
    const excluded = [...new Set([...view.settings.archive.excluded, id])];
    $<HTMLSelectElement>("excludePick").value = "";
    void run(api.set({ archive: { excluded } }), "Left out");
  });
  $("createAssistant").addEventListener("click", async () => {
    const b = $<HTMLButtonElement>("createAssistant");
    const name = $("assistantName").value.trim();
    if (!name) return toast("Give the assistant a name first.", true);
    if (name !== view.settings.assistant.name) await run(api.set({ assistant: { name, groupId: "", descSet: "" } }));
    b.disabled = true;
    b.textContent = "Creating…";
    await run(api.createAssistant(), `The group ${name} is ready in WhatsApp`);
    b.disabled = false;
    b.textContent = "Create the group";
  });
  const dlg = $<HTMLDialogElement>("confirmDelete");
  $("deleteArchive").addEventListener("click", () => dlg.showModal());
  $("cancelDelete").addEventListener("click", () => dlg.close());
  $("confirmDeleteBtn").addEventListener("click", async () => {
    dlg.close();
    await run(api.deleteArchive(), "The archive is deleted");
  });
  // the archive's progress and the assistant's status change while the window is open
  setInterval(() => {
    if (document.hidden || document.activeElement?.classList.contains("note-edit")) return;
    void api.get().then((r) => {
      if (!r.ok) return;
      view = r.value;
      renderArchive();
      renderAssistant();
    });
  }, 5000);
}

void init();
