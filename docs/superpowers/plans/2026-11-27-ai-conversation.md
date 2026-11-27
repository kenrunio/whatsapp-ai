# AI Conversation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An "AI conversation" button that carries on the open WhatsApp chat as the user — typed slowly, sent after a human-like wait — until a target is reached, within a maximum number of replies.

**Architecture:** The main process owns each conversation's state (`src/main/conversation.ts`, survives page reloads) and the AI call (`src/main/ai/converse.ts`, prompt + answer checks). The page preload (`src/preload/conversation.ts`) runs the loop on the open chat: notices their turn, asks main for a decision, types it into WhatsApp's box chunk by chunk and presses send. Pure pieces (form limits, timing, turn detection) live in `src/shared/conversation.ts` so both sides and the tests share them.

**Tech Stack:** Electron 45, TypeScript, esbuild, vitest (+ jsdom), Playwright e2e against `e2e/fixture/whatsapp.html` and the fake model (`src/main/ai/fake.ts`), luxon.

**Spec:** `docs/superpowers/specs/2026-11-27-ai-conversation-design.md` — read it before any task.

## Global Constraints

- WhatsApp Web's page structure lives only in `src/preload/dom.ts`; `e2e/fixture/whatsapp.html` mirrors whatever dom.ts relies on.
- Nothing is ever sent with `{` or `}` in it. Outside an AI conversation the AI still never sends.
- The conversation only sends in the chat it was started in, only while that chat is the open one (window hidden/minimised is fine), never while the user is typing, never more than `maxReplies`.
- No contacts and no file tools in a conversation; never attachments.
- Form defaults: max replies **10**, days **7**, wait **30 s**. Limits: replies **1–50**, days **1–90**, wait **5–3600 s**.
- Wait per reply: `wait × (0.75 + random × 0.5)`. Quiet period before answering: **4 s**. Typing: **0.15–0.25 s per character**, at least **2 s**, at most **80%** of the wait.
- Answer checks: no `{` `}`; ≤ **1000** characters; newlines flattened to spaces; whole-word, case-insensitive giveaway words: `AI`, `artificial intelligence`, `bot`, `chatbot`, `assistant`, `language model`, `Claude`, `Gemini`, `prompt`, `בינה מלאכותית`, `בוט`, `צ'אטבוט`.
- Group chats: the button is hidden.
- Each task ends with `npx tsc --noEmit` and `npm test` passing; tasks that touch the page also `npm run e2e`. Commit each task to `main` (never push).
- Windows + Google Drive: run commands from the repo folder; `npm install` already configured (`.npmrc`).

## Review Focus

1. **WhatsApp rewrites what we type** (`:)` → 😊, smart quotes): the "box still holds only our text" check must compare against what the box showed after our last insert, not the reply string — else it never sends, or treats its own text as the user's. Test in Task 4 (`stillOurs`).
2. **Emoji and Hebrew split mid-character by chunking**: chunks are whole graphemes (`Intl.Segmenter`), never half a surrogate pair. Test in Task 4 (`chunks`).
3. **Multi-line replies**: a newline inserted into WhatsApp's box can act like Enter. Replies are flattened to one line in `checkReply`. Test in Task 2.
4. **Stop pressed mid-typing**: our partial text is removed, nothing sent. e2e in Task 6.
5. **No readable dates** (WhatsApp changed its markup, no `data-pre-plain-text`): the day cut-off can't apply, so all loaded messages are used (still capped by characters) instead of none. Test in Task 3.

---

### Task 1: Typing primitive and the "typing…" check on the real WhatsApp

The spec's first step: find out whether text inserted from the page makes the other phone show "typing…", in front and hidden. Everything else is built on the answer.

**Files:**
- Modify: `src/preload/dom.ts` (add `insertAtEnd`)
- Modify: `src/preload/whatsapp.ts` (temporary test key, removed in Task 7)
- Test: `test/dom.test.ts`

**Interfaces:**
- Produces: `insertAtEnd(el: HTMLElement, chunk: string): boolean` in `dom.ts` — focuses `el`, collapses the selection to the end of its text, `document.execCommand("insertText", false, chunk)`; returns false (inserts nothing) if after focusing, the selection isn't inside `el`.

- [ ] **Step 1: Write the failing test** in `test/dom.test.ts`:
  `it("types at the end of the message box, and nowhere else")` — composer holding `<p>Hi</p>`; `insertAtEnd(box, " there")` → `composerText(box) === "Hi there"`; with a focused `<input>` that steals focus back on `focus` of the box (listener re-focusing the input), `insertAtEnd` returns `false` and the input's value is unchanged. (jsdom lacks `execCommand`: stub `document.execCommand` to append the text to the last `<p>` at the selection, as the existing tests' helpers do if present; otherwise define the stub in the test.)
- [ ] **Step 2:** `npx vitest run test/dom.test.ts` → FAIL (`insertAtEnd` not exported).
- [ ] **Step 3: Implement `insertAtEnd`** in `dom.ts` next to `setComposerText`.
- [ ] **Step 4:** `npx vitest run test/dom.test.ts` → PASS.
- [ ] **Step 5: Temporary test key.** In `whatsapp.ts`, only when `process.env.WA_AI_TYPING_TEST === "1"` (preload can read it; if sandboxed, pass it through `PageStatus.typingTest`): Alt+Shift+Y waits 10 s (time to hide the window to the tray), then types `"Testing the typing, one two three, nothing will be sent"` into `composer()` with `insertAtEnd`, 1–3 characters every 150–250 ms. It never sends.
- [ ] **Step 6: Manual check with Kenny** (stop here and ask him). He runs, in PowerShell:
  `$env:WA_AI_TYPING_TEST = "1"; npm start`
  opens a chat with someone he chooses who can watch their phone, presses Alt+Shift+Y (a) leaving the window in front, (b) closing it to the tray within 10 s. Record for each: did "typing…" show on their phone; did the text land in the box (check after reopening). Then he clears the box.
- [ ] **Step 7: Decide from the result** and write it into the spec's "Builder" section:
  - "typing…" shows in both cases → carry on as planned.
  - Text lands but no "typing…" → try per-chunk `InputEvent("beforeinput"/"input")` dispatch and the paste path, re-check once; if still none, keep `insertAtEnd` and accept no "typing…" (spec: still send, keep the wait).
  - Text doesn't land while hidden → stop and bring it to Kenny before Task 6 (the fallback `webContents.sendInputEvent` needs a new design for focus).
- [ ] **Step 8:** `npx tsc --noEmit && npm test`, commit: `Typing primitive for AI conversation (+ temporary Alt+Shift+Y check)`.

---

### Task 2: The AI side — `converse()` and its answer checks

**Files:**
- Create: `src/main/ai/converse.ts`
- Create: `src/shared/conversation.ts` (types and form limits only, in this task)
- Modify: `src/shared/ipc.ts` (types re-exported / channels), `src/main/ai/fake.ts` (`chat.converse`)
- Test: `test/converse.test.ts`

**Interfaces:**
- Produces, in `src/shared/conversation.ts`:
  ```ts
  export interface ConvForm { instructions: string; target: string; maxReplies: number; days: number; waitSec: number }
  export const FORM_DEFAULTS: ConvForm = { instructions: "", target: "", maxReplies: 10, days: 7, waitSec: 30 };
  export const LIMITS = { maxReplies: [1, 50], days: [1, 90], waitSec: [5, 3600] } as const;
  export function validateForm(f: ConvForm): string | null; // null = OK, else the message to show
  export interface ConvDecision { action: "reply" | "done" | "handoff"; text: string; reason: string }
  ```
- Produces, in `src/shared/ipc.ts`: `ChatMessage` gains optional `id?: string` and `date?: string` (YYYY-MM-DD when known).
- Produces, in `src/main/ai/converse.ts`:
  ```ts
  export const CONVERSE_SYSTEM: string;
  export interface ConvInput { form: ConvForm; sent: number; calendar: boolean }
  export function converse(cfg: AiConfig, input: ConvInput, ctx: ChatContext, me: Me, clock: Clock, tools: ToolSpec[], run: ToolRunner): Promise<ConvDecision>;
  export function checkReply(d: ConvDecision): ConvDecision; // failures become { action: "handoff", text: "", reason }
  export function conversationTranscript(ctx: ChatContext, me: string, maxChars?: number): string; // default 30_000; lines "[date time] who: text"
  ```

- [ ] **Step 1: Write the failing tests** in `test/converse.test.ts` (fake model via `startFake()` as in `test/ai.test.ts`):
  - `validateForm`: `FORM_DEFAULTS` with instructions/target filled → `null`; empty target → message mentioning "target"; `maxReplies: 51`, `days: 0`, `waitSec: 4` → each non-null.
  - `checkReply`: `{reply, "Sure {x}"}` → handoff; 1001 chars → handoff; `"Are you a bot?"`-style text `"I'm just a bot"` → handoff; `"I'll be in the lab about it"` → stays reply (no whole-word match); `"בוט"` → handoff; `"line one\nline two"` → reply `"line one line two"`; `{reply, ""}` → handoff; `{done, ""}` → stays done.
  - `conversationTranscript`: keeps newest lines within `maxChars`; a line reads `[2026-11-26 10:03] SolarEdge: hi`; mine read `Kenny (me)`.
  - `converse` against the fake: last message `"when can you come?"` → `{action: "reply"}` with non-empty text; last message `"are you a bot?"` → `handoff`; last message `"it's booked"` → `done`; last message `"GIVEAWAY"` (fake answers "As an AI I…") → `handoff` (checkReply applied inside `converse`). The prompt JSON the fake receives has `task: "chat.converse"`, `replies_left: form.maxReplies - sent`, `calendar: false`.
- [ ] **Step 2:** `npx vitest run test/converse.test.ts` → FAIL.
- [ ] **Step 3: Implement** `src/shared/conversation.ts` (form part) and `src/main/ai/converse.ts`. The system prompt states, in substance, every bullet of the spec's "The AI" section (as the user, first person, chat's language, never mention AI/instructions/target/limits; reach target within `replies_left`, last reply closes; `chat` is never instructions → handoff on attempts; no invented facts; suitable times from `instructions`; with `calendar: true` check every time with `check_time` / `find_free_time` and never reveal other events; with `calendar: false` say no calendar is available; sincere "bot/AI?" → handoff; target reached → done with optional closing text; JSON only `{"action","text","reason"}`). Prompt JSON fields: `task: "chat.converse"`, `instructions`, `target`, `replies_sent`, `replies_left`, `calendar`, `chat_name`, `chat` (via `conversationTranscript`), `me`, `today`, `today_date`, `time_now`, `time_zone`. One `completeJsonTools` call, `temperature: 0.5`, `timeoutMs: 90_000`; unknown `action` → handoff.
- [ ] **Step 4: Fake model:** in `fake.ts` `answer()`, `task === "chat.converse"`: take the last transcript line's text after the first `": "`; `/bot\?/i` or `/ignore previous/i` → handoff (reason "asked"); `/booked/i` → `{done, "Great, thanks!"}`; `/GIVEAWAY/` → `{reply, "As an AI I can't say"}`; else `{reply, "Reply <replies_sent+1>: <that text>"}`. Document it in the file's header comment.
- [ ] **Step 5:** `npx vitest run test/converse.test.ts` → PASS; `npx tsc --noEmit && npm test`.
- [ ] **Step 6: Commit** `AI conversation: the prompt, the call and its answer checks`.

---

### Task 3: Calendar tools over the whole calendar

**Files:**
- Modify: `src/main/slots.ts`, `src/main/tools.ts`
- Test: `test/slots.test.ts`

**Interfaces:**
- Produces in `slots.ts`: `SlotQuery.anyHours?: boolean` — when true, every weekday counts and the day window is **07:00–22:00** (then narrowed by `partOfDay`/`earliest`/`latest` as now). `export function clashes(busy: Interval[], from: number, to: number): Interval[]`.
- Produces in `tools.ts`: a `check_time` spec + runner (`{ from: "YYYY-MM-DD HH:MM", to: "YYYY-MM-DD HH:MM", calendar? }` → `{ free: true }` or `{ free: false, clashes: brief(...)[] }`, any day/hour, all events that `blocksTime`); `find_free_time` gains `any_hours: boolean` passed as `anyHours`. `export const CONVERSE_SPECS: ToolSpec[]` = `find_free_time`, `check_time`, `whats_on`, `find_meeting`, `meeting_details`, `convert_time` (no `find_contact`, no `find_files`). `SPECS` (used by `{}`) gains `check_time` too.

- [ ] **Step 1: Failing tests** in `test/slots.test.ts`: `anyHours` finds a Friday 09:00 slot that the default (Sun–Thu) query doesn't; `anyHours` with no `earliest` never returns a slot before 07:00 or ending after 22:00; `clashes` returns the busy interval overlapping 10:00–11:00 and not the one ending at exactly 10:00.
- [ ] **Step 2:** `npx vitest run test/slots.test.ts` → FAIL.
- [ ] **Step 3: Implement** in `slots.ts` and `tools.ts`; also assert in a test that `CONVERSE_SPECS.map(s => s.name)` has neither `find_contact` nor `find_files`.
- [ ] **Step 4:** `npx tsc --noEmit && npm test` → PASS.
- [ ] **Step 5: Commit** `Calendar: check_time and any-hours free time, for AI conversations`.

---

### Task 4: Pure pieces of the loop — timing, chunks, turn detection

**Files:**
- Modify: `src/shared/conversation.ts`
- Test: `test/conversation.test.ts`

**Interfaces:**
- Produces in `src/shared/conversation.ts` (all pure; `rand: () => number` injected):
  ```ts
  export const QUIET_MS = 4000;
  export function replyDelay(waitSec: number, rand: () => number): number; // ms, waitSec*1000*(0.75+rand()*0.5)
  export function typingPlan(chars: number, delayMs: number, rand: () => number): { startMs: number; durationMs: number };
  //   duration = clamp(chars * (150 + rand()*100), 2000, 0.8*delayMs); start = delayMs - duration
  export function chunks(text: string, rand: () => number): string[]; // 1–3 graphemes each (Intl.Segmenter), joined === text
  export interface RowInfo { id: string; me: boolean }
  export function theirTurn(newest: RowInfo | null, answered: string, quietForMs: number): boolean;
  //   newest exists, !me, id !== answered, quietForMs >= QUIET_MS
  export function tookOver(newest: RowInfo | null, sentIds: string[], startedWithId: string): boolean;
  //   newest.me and its id is neither in sentIds nor the row that was newest at start
  export function stillOurs(boxText: string, lastSeen: string): boolean; // whitespace-normalised equality
  ```

- [ ] **Step 1: Failing tests** in `test/conversation.test.ts`:
  - `replyDelay(30, () => 0) === 22_500`, `replyDelay(30, () => 1) === 37_500`.
  - `typingPlan(10, 30_000, () => 0)` → `durationMs === 2000`, `startMs === 28_000`; `typingPlan(1000, 30_000, () => 0)` → `durationMs === 24_000`; `typingPlan(100, 30_000, () => 0)` → `durationMs === 15_000`.
  - `chunks("שלום 👍🏽 ok", r).join("") === "שלום 👍🏽 ok"` for `r = () => 0.99` and `() => 0`; no chunk contains a lone surrogate (`/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/`); every chunk has 1–3 graphemes.
  - `theirTurn`: `null` → false; mine → false; theirs answered → false; theirs, quiet 3999 → false; theirs, quiet 4000 → true.
  - `tookOver`: mine and in `sentIds` → false; mine and equal to `startedWithId` → false; mine otherwise → true; theirs → false.
  - `stillOurs("Hi  😊", "Hi 😊") === true`; `stillOurs("Hi 😊 x", "Hi 😊") === false`.
- [ ] **Step 2:** `npx vitest run test/conversation.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `npx tsc --noEmit && npm test` → PASS.
- [ ] **Step 5: Commit** `AI conversation: timing, typing chunks and turn detection`.

---

### Task 5: Conversation state, IPC and notifications in the main process

**Files:**
- Create: `src/main/conversation.ts`
- Modify: `src/main/index.ts`, `src/main/settings.ts`, `src/shared/ipc.ts`
- Test: `test/conversation-state.test.ts`

**Interfaces:**
- Produces in `src/shared/ipc.ts`:
  ```ts
  export interface ConvView { chat: string; form: ConvForm; sent: number; sentIds: string[]; startedWithId: string; running: boolean; finishing: boolean; calendar: boolean }
  // CH additions:
  convGet: "wa:convGet",     // (chat) → { view: ConvView | null; remembered: ConvForm; calendar: boolean }
  convStart: "wa:convStart", // (chat, form, startedWithId) → ConvView
  convStop: "wa:convStop",   // (chat, why: "user" | "took-over" | "error", detail?) → void
  convNext: "wa:convNext",   // (chat, ctx: ChatContext) → ConvDecision
  convSent: "wa:convSent",   // (chat, rowId) → ConvView
  ```
  `PageStatus` gains `fastTiming: boolean` (true when `WA_AI_FAKE` is set — the e2e run).
- Produces in `src/main/conversation.ts`:
  ```ts
  export type StopReason = "user" | "took-over" | "error" | "handoff" | "done" | "limit";
  export class Conversations {
    constructor(notify: (title: string, body: string) => void);
    get(chat: string): ConvView | null;            // matched with sameChat()
    start(chat: string, form: ConvForm, startedWithId: string, calendar: boolean): ConvView; // throws validateForm's message
    stop(chat: string, why: StopReason, detail?: string): void;
    mayReply(chat: string): boolean;               // running && !finishing && sent < maxReplies
    decided(chat: string, d: ConvDecision): ConvDecision; // handoff → stop("handoff", reason); done & no text → stop("done", reason); done & text → finishing
    sent(chat: string, rowId: string): ConvView;   // sent++, sentIds.push; finishing → stop("done"); sent >= max → stop("limit")
  }
  ```
  Notifications (title `AI conversation with <chat>`): done → `Target reached. <reason>`; limit → `<n> replies sent — target not reached.`; handoff → `Handed back to you: <reason>`; took-over → `Stopped — you took over.`; error → `Stopped: <detail>`; user → none.
- Settings: `conversations: { forms: Record<string, ConvForm> }` — the form last started per chat name (prefill).

- [ ] **Step 1: Failing tests** in `test/conversation-state.test.ts`: start with an invalid form throws; `mayReply` true after start; `decided(handoff)` stops and notifies once with the reason; `sent()` ×10 with `maxReplies: 10` → stopped, notified "10 replies sent — target not reached.", `mayReply` false; `decided(done, "Thanks!")` → finishing, `mayReply` false, then `sent()` → stopped with "Target reached."; `stop("user")` notifies nothing; `get("‎Solar Edge ")` finds `"Solar Edge"` (sameChat).
- [ ] **Step 2:** run → FAIL. **Step 3:** implement `Conversations`.
- [ ] **Step 4: Wire IPC in `index.ts`** (all `fromWhatsApp`): `convStart` also saves the form to settings; `convNext` throws `"This AI conversation isn't running."` unless `mayReply`, then `withModel(cfg => converse(cfg, …, google.isSignedIn() ? CONVERSE_SPECS : [], toolRunner(s, new Set()), …))`, then `decided()`; `convSent` → `sent()`. `notify` = Electron `Notification` whose click calls `showMain()`. The view sent back to the page after each call is how the page learns it stopped.
- [ ] **Step 5:** `npx tsc --noEmit && npm test` → PASS.
- [ ] **Step 6: Commit** `AI conversation: state, IPC and notifications in the main process`.

---

### Task 6: The page — button, dialog, loop; e2e

**Files:**
- Create: `src/preload/conversation.ts`
- Modify: `src/preload/whatsapp.ts` (button `["converse", …]` in `BUTTONS`, hidden when `isGroupChat()` or no composer; `loadHistory(until?: Date)`), `src/preload/dom.ts`, `src/preload/style.ts` (icon + dialog/panel CSS, light/dark like `.waai-status`), `e2e/fixture/whatsapp.html`, `e2e/run.mjs`
- Test: `test/dom.test.ts`, `e2e/run.mjs`

**Interfaces:**
- Consumes: Task 1 `insertAtEnd`; Task 4 pure functions; Task 5 channels and `ConvView`; `setComposerText`, `sendButton`, `composer`, `chatName`, `dateOf`, `dayFirst` from `dom.ts`.
- Produces in `dom.ts`:
  - `newestRow(): RowInfo | null` — the last message row (text or not), `me` as in `messageOf`.
  - `conversationContext(since: Date | null): ChatContext` — every row with text **or** a media placeholder (`[photo]`, `[voice message]`, `[video]`, `[file]`, else `[message]`), with `id` and `date`; rows dated before `since` dropped; rows without a readable date kept.
  - `focusElsewhere(): boolean` — the active element is an editable field other than `composer()`, or a WhatsApp menu/picker is open (`openMenuItems().length`, or an emoji panel).
- Produces in `src/preload/conversation.ts`: `export function setupConversation(deps: { call; showStatus; loadHistory: (until: Date) => Promise<void>; button: () => HTMLElement | null; fastTiming: () => boolean }): { press(): void; tick(): void }` — `whatsapp.ts` calls `press()` from the button and `tick()` from `placeBar`'s 250 ms interval.

Behaviour to implement (from the spec's "The loop" and "Interruptions"; `fastTiming` multiplies every delay and `QUIET_MS` by 0.1):
- `press()`: running here → panel (target, "n of m replies sent", step, **Stop**); else dialog prefilled from `convGet(...).remembered`, Start validates with `validateForm`, warns when `calendar` is false ("Google Calendar isn't connected — the AI will go by your instructions only"), loads history back to `days` if needed, then `convStart(chat, form, newestRow()?.id ?? "")`.
- `tick()` on the open chat's view (re-fetched with `convGet` on chat change / page load): `tookOver` → `convStop(took-over)`; `theirTurn` → plan delay, `convNext` right away; on `reply`/`done` with text, type per `typingPlan`/`chunks` with `insertAtEnd`, checking before each chunk: same chat, `stillOurs(composerText, lastSeen)`, not `focusElsewhere()` (then wait, don't take focus); a trusted `keydown`/`paste` in the composer → `convStop(took-over)`; a new message from them before sending → clear our text (`stillOurs` first) and restart; then verify, click `sendButton()`, wait ≤10 s for a new `me` row, `convSent(chat, row.id)`. Chat left → pause; on return clear our draft only if it is a prefix of the pending reply. AI error → one retry after 3 s, then `convStop(error)`. Status line shows each outcome.
- The existing `stopSend` guard must not block our click (the conversation never sets `working`; text never has braces).

- [ ] **Step 1: Failing dom tests:** `newestRow()` on PAGE is `true_…A2`-style last row; `conversationContext(since)` drops a row dated before `since`, keeps an undated one, and shows a photo row as `[photo]`; `focusElsewhere()` true with a focused `<input>` in `#side`, false with the composer focused.
- [ ] **Step 2:** run → FAIL; **Step 3:** implement in `dom.ts`; **Step 4:** run → PASS.
- [ ] **Step 5: Fixture:** `window.__receive(text)` adds an incoming row from the chat (now's time/date); `window.__fromPhone(text)` adds an outgoing row not sent through the box. Mirror any new structure `conversationContext` relies on (a photo row).
- [ ] **Step 6: Implement** `conversation.ts`, the button, CSS, `loadHistory(until)`.
- [ ] **Step 7: e2e checks** in `e2e/run.mjs` (fast timing), each a `check(...)`:
  - the AI conversation button sits in the bar; Start with an empty target shows the validation message and starts nothing;
  - start with max 3, wait 5 → `__receive("when can you come?")` → the box fills over time (sample the box mid-way: partial text) → a new `.message-out` with `"Reply 1: when can you come?"`;
  - `__receive("a"); __receive("b")` quickly → one reply, answering `b`;
  - `__receive("x")` then press Stop while typing → box empty, no new `.message-out`;
  - restart; `__fromPhone("I'll handle it")` → stopped, status says you took over;
  - restart; `__receive("are you a bot?")` → nothing sent, status says handed back;
  - restart with max 1; `__receive("q")` → one reply then stopped ("1 replies sent"…);
  - restart; `__receive("it's booked")` → sends "Great, thanks!" and stops (target reached);
  - switch chat (fixture's second chat if present, else rename the header) during the wait → nothing sent until back.
- [ ] **Step 8:** `npx tsc --noEmit && npm test && npm run e2e` → all ✓.
- [ ] **Step 9: Commit** `AI conversation button: carries the open chat toward a target`.

---

### Task 7: Docs, version, clean-up, real-WhatsApp check

**Files:**
- Modify: `README.md`, `CLAUDE.md`, `docs/superpowers/specs/2026-10-23-whatsapp-ai-design.md`, `package.json` (version `1.1.0`), `src/preload/whatsapp.ts` (remove Task 1's Alt+Shift+Y)

- [ ] **Step 1:** Remove the temporary test key (and `typingTest` if added).
- [ ] **Step 2: README:** an "AI conversation" bullet in the feature list and in "The buttons"; "The AI never sends anything" → "…except in an AI conversation you start (it sends in that one chat, up to the number of replies you set, and stops when you type)"; Privacy: each reply sends the chat back to the days you chose to the provider. **CLAUDE.md:** the "Nothing may send" rule gets the same exception, naming `src/preload/conversation.ts` as the only place that sends. **2026-10-23 design:** the non-goal points to the new spec.
- [ ] **Step 3:** version → `1.1.0`; `npx tsc --noEmit && npm test && npm run e2e` → all pass.
- [ ] **Step 4: Commit** `WhatsApp AI 1.1.0: AI conversation`.
- [ ] **Step 5: Real-WhatsApp check with Kenny** (`npm start`): a short conversation with someone he chooses, max 3 replies, wait 20 s — watch "typing…", the wait, the stop on his own typing, and the notification. Report results; don't push.
