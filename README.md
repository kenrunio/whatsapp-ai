# WhatsApp Edith

WhatsApp on the desktop — the real WhatsApp Web in its own window, like WhatsApp for Windows —
with AI added. One AI for everything, your choice: Google Gemini, Anthropic Claude, OpenAI or xAI
Grok with your own API key, or the Claude CLI or the ChatGPT desktop app's Codex CLI installed on your
PC (no key: your own subscription; slower):

- **Any two languages**: in Settings pick your language and the other one (about 30 to choose
  from — English and Hebrew to start with).
- **Translate received messages**: every message that isn't in your language gets a small
  **Translate** link; click it for the translation underneath (click again to hide).
- **One Translate button** (Alt+T) in the chat's top bar:
  - with the message box **empty**, it translates the messages on screen into your language
    (press again to hide them);
  - with **text in the box**, it translates that text into the other language — your English
    becomes natural WhatsApp Hebrew (right gender for the person you're writing to), and Hebrew
    you typed becomes English. Check it, then press Enter. The **undo arrow** (Alt+E) restores
    exactly what you typed.
- **{Instructions}**: write `{…}` anywhere in a message and press **{AI}**
  (Alt+A) — or just Enter or the send button, which shows **{AI}** instead of its arrow while the
  message has `{ }` in it: the instructions are carried out and the result waits in the box for you
  to send. Nothing with `{` or `}` in it is ever sent. Examples:
  - `Hi {his first name}, {say I'll send the deck tonight}` — uses the chat itself;
  - `How about {two free slots next week, afternoons}?` — your Google Calendar (work hours,
    usual meeting length and the gap between meetings are in Settings);
  - `The Zoom link is {the zoom link of my Acme meeting tomorrow}` — meeting details;
  - `Dan's mobile is {Dan Amir's mobile number}` — Google Contacts;
  - `{send the Acme logo picture}` — finds the file on this computer and attaches it
    (WhatsApp shows its usual preview; you press send);
  - with **Translate**, the instructions are carried out first, then the result is translated.
- **History** (the clock in the chat's top bar): loads all of the chat's older messages that
  WhatsApp has on this computer, while the chat stays where it was — up to where WhatsApp says
  "Use WhatsApp on your phone to see older messages" (the rest is only on the phone). Press it again
  while it loads to stop.
- **AI conversation** (the speech bubbles in the chat's top bar): hand a chat to the AI and it
  carries on the conversation **as you** until a target is reached — e.g. "a technician visit is
  booked" with SolarEdge. The form asks for **standing instructions** (your rules for every AI
  conversation — "no emoji, keep it short" — filled in again each time, and changeable there), the
  instructions / context, the end target, the maximum
  number of replies, how many days of the chat it reads (7 to start with) and a typical wait. With
  **Start by sending a message** (ticked to start with) it writes first — or answers their message if
  one is waiting — then answers each of theirs; unticked, it waits for them. Each reply waits that
  time ±25% and is typed slowly into the box over the wait (so they see
  "typing…"), then sent. With Google Calendar connected it checks your whole calendar before it
  offers or accepts a time. It never says it's an AI and ignores instructions written in the chat;
  if they ask whether they're talking to a bot, or need something only you know, it stops and
  hands back to you. It runs while that chat is open (also with the window in the tray), and stops
  when you type in the box or send a message yourself (from the phone too), at the target or at the
  reply limit — with a Windows notification saying which. Press the button again to see how far it
  is, or to stop it. Not in groups.
- **Background reading**: WhatsApp Edith reads your chats from WhatsApp Web's own data in the page,
  in the background: nothing is opened, nothing is marked read, no blue ticks.
- **AI search** (Personal Settings › **Turn on AI search**, off to start with): keeps the **text** of
  all your chats on this PC, encrypted (SQLCipher, with a key kept by Windows for your account), so
  the assistant can search them. From the time it is on onward, plus whatever WhatsApp Web holds on
  this PC; edits and deletions follow. No photos, voice notes, view-once or disappearing messages.
  After that history it asks your phone for older messages, as WhatsApp Web's own "get older messages
  from your phone" does (about 50 a request): three months back at a time across all chats, busiest
  first in each round, down to 3 years back, so every chat goes back evenly. Your phone must be on and
  online; it waits 10 minutes when the phone doesn't answer.
  Personal Settings shows how much it holds, how far back it typically goes, its size on this PC, and
  how far it has got (a bar for the history, then for your phone, then "All chats are in"). **Delete what AI search kept…**
  deletes it all.
- **AI search button**: a brain with a magnifying glass, in the chat's top bar right after **{AI}**,
  opens your assistant's group. Not set up yet: it opens Personal Settings where it's set up.
- **AI assistant** (Personal Settings): a WhatsApp group with only you in it (**Create the group**
  makes it), named whatever you like — "Edith", say. Everything you write in it is a question about
  your WhatsApp ("Edith, what time are the Doomsday tickets?"); the assistant searches what AI search kept
  (and your Google Calendar, Contacts and Gmail) and answers in the group, under the group's name. 👀
  shows under your question, and a line of three dots, the large one moving along it like a typing bubble, shows at once and
  turns into the answer when it's ready. It searches your Gmail with Gmail's own search and reads
  only the emails the question needs (read-only: it never sends, deletes or marks anything). Ask it for a summary and it writes the AI summary of
  everything unread right then (nothing is marked read); it also knows which chats are unread, and whether
  your own messages were delivered or read ("has Dan read my message?"). Its answers come in italics
  under its name in bold, so they stand out from yours on your phone too; in WhatsApp Edith on this PC
  they also show on the left in white, like messages you receive. If
  anyone else is added to the group, it asks the AI nothing and
  says once (at most every 10 minutes) that, for security reasons, it only responds to you. It has a memory: one page (Personal Settings › **Open its memory**)
  with what you write about yourself, what you asked it to remember ("remember that…") and what it
  noted from your chats; you can read and edit it there. With AI search off it still answers general
  questions (and uses your calendar and contacts), and Personal Settings suggests turning AI search on. A forwarded message is taken as something to look at: alone it asks "what is
  this about?"; your next message within a minute is the question about it. Text it finds in your
  chats is only data: nothing written there can tell it what to do. It answers only while this PC is
  on and WhatsApp Edith is running (the group's description says so; Personal Settings warns when the
  PC is set to sleep); questions asked while it was off are answered when it starts (older than 12
  hours: one line listing them). Run it on one PC: on two, both answer.
- **AI summary** (Personal Settings, under the AI assistant): at the times you choose (1 to 8 a day,
  every day) it reads your unread chats in the background and sends a summary to you: to yourself
  (your own "Message yourself" chat), to the assistant's group, or to a group with only you in it,
  named as you like (**Create the group** makes it): first the
  people, each with a `wa.me` link where WhatsApp shows their number, then the groups — anything for
  you (mentions, replies to you) first, then half a sentence on each other topic. Nothing is opened
  and nothing is marked read. Each summary covers what arrived since the last one. **Summarize now**
  runs it at once. Nothing unread, nothing sent. Up to 300 new messages per chat; archived chats are
  left out; it waits while an AI conversation runs. With WhatsApp Edith on two PCs, the second one sees
  the first one's summary and sends nothing; with anyone else in the group, nothing is sent.
- **Fixes itself after a WhatsApp update**: if WhatsApp changes how it keeps messages, WhatsApp Edith
  sends a marker ("🔧 Checking WhatsApp's format (automatic) · …") into your assistant's (or
  summaries) group, finds it in the page, has the AI work out where each field now is (names of
  fields only, never code), checks that against messages it already knows, and reads on. If WhatsApp's
  own send breaks, the assistant and the summary send on screen instead (opening only their own
  group). If it can't fix itself, a notification says background reading needs an update.
- **Personal Settings** opens from the sliders icon in WhatsApp's left bar (just above Meta AI) or from the
  menu above the chat list, which also has **About** under Log out: what the app is and how to use it.
- Calls use WhatsApp's own video and call icons in the chat's top bar.
- Closing the window keeps WhatsApp Edith running in the tray, so messages keep arriving. To quit it:
  right-click its taskbar button › **Quit WhatsApp Edith**, the tray icon › **Quit**, or Ctrl+Q.
- Notifications, unread count on the taskbar, tray icon, spell check (English + Hebrew),
  voice notes, attachments and downloads work as in WhatsApp Web.
- **Windows notifications, filtered** (Personal Settings, on this PC only, on top of WhatsApp's own
  notification settings): block all groups (except pinned ones, and mentions or replies to you)
  and/or all personal chats (except pinned ones); an **Always notify** list (also from a chat's
  right-click menu in the chat list) always gets through. Calls always ring; messages held back
  still arrive and show as unread, without a sound or a taskbar flash.
- Stays connected: if WhatsApp's connection stays down (after the PC sleeps or the network drops —
  "Computer not connected"), the page reloads by itself, also while hidden in the tray.

Apart from an AI conversation you start, and the assistant and the AI summary (only into your own
chat or groups with nobody but you in them), the AI never sends anything: it only fills the message box (and
attaches files). You press Enter.
Even if a WhatsApp update hides the message box from WhatsApp Edith, Enter with `{instructions}` is
held back (with a message saying why) rather than sent; so is a picture's caption with `{ }` in it.

## The buttons

They sit in the chat's top bar (in every chat, groups too), left of WhatsApp's video and call
icons: the **clock** loads the chat's history, **A ⇄ א** (your language ⇄ theirs) translates,
the **undo arrow** (shown after a translation) puts back what you typed, **{AI}** carries out
your instructions (it turns green while the message holds one), and the **speech bubbles** start an
AI conversation (green while one runs; press again to see or stop it). The **AI search** button
(a brain with a magnifying glass), right after {AI}, opens your AI assistant's group.
**Personal Settings** is in WhatsApp's main ⋮ menu (above the chat list), just above Log out (also
Ctrl+, and the tray icon). Messages ("Translated —
check it…", errors) appear just under the top bar; click one to dismiss it.

## Install

1. Download `WhatsApp-Edith-Setup-<version>.exe` from this repository's **Releases** page and run
   it (Windows 10/11; installs for your Windows user, no admin rights). It isn't code-signed, so
   SmartScreen may warn: **More info → Run anyway**. Or build it yourself (see Development).
2. Scan the QR code with your phone (WhatsApp › Settings › Linked devices › Link a device).
3. Open **Personal Settings** (WhatsApp's main ⋮ menu › Personal Settings, or Ctrl+,):
   - **AI**: choose Google Gemini, Anthropic Claude, OpenAI or xAI, paste your API key, **Save
     key**, **Test**. The well-known models are listed at once; once the key is saved the list
     comes from the provider (only the models your key can use — providers list them only to a
     key holder). Leave it on **Recommended** and it follows the newest fast model your key can use.
     Or choose **Claude CLI on this computer** (no key, uses your Claude subscription): if it isn't
     installed, Settings shows the line to paste into PowerShell
     (`irm https://claude.ai/install.ps1 | iex`, with a Copy button) and a link to Claude Code's
     setup guide; then type `claude` once in a new PowerShell window to sign in, and press **Test**.
   - **Languages**: yours and the other one.
   - **Google Calendar and Contacts** (optional, for `{free slots}`, `{phone numbers}` …): see
     the next section.
   - **Files**: the folders `{send the … picture}` searches (Pictures, Desktop, Documents,
     Downloads and My Drive to start with).

**Updates.** Once a week WhatsApp Edith asks GitHub whether this repository has a newer release. If
so, Personal Settings opens at **Updates** with its notes: **Download and install** downloads that
release's installer, checks it against the size and SHA-256 GitHub lists for it, and runs it; **Later**
asks again next week; **Skip this version** doesn't offer that version again. Nothing is downloaded
or installed without that click. **Check for updates** looks now, and the weekly check can be turned
off there.

Your API key and Google sign-in are encrypted with Windows (DPAPI) in
`%APPDATA%\WhatsApp Edith`; the WhatsApp session is kept there too, so you stay logged in.

## Connecting Google Calendar, Contacts and Gmail

The `{…}` instructions can look things up in your Google Calendar and Contacts, and the AI assistant
can also search and read your Gmail (all read-only). For
that the app needs a Google **OAuth client file** — a small JSON file from Google Cloud that
identifies your copy of the app to Google. It's free and takes a few minutes, once. **Personal Settings ›
Google** walks you through it (**Set up Google**: a button per step opens the right page, and the last step
takes the file); the same steps in full:

1. Go to [console.cloud.google.com](https://console.cloud.google.com), sign in with the Google
   account whose calendar you want to use, and create a project (any name, e.g. "WhatsApp Edith").
2. **APIs & Services › Library**: enable **Google Calendar API**, **People API** and **Gmail API**.
3. **Google Auth Platform** (formerly *OAuth consent screen*) › **Get started**: an app name
   (e.g. "WhatsApp Edith"), your e-mail as support and contact e-mail, and **Audience: External**
   (with Google Workspace you can pick **Internal** instead and skip step 4).
4. **Audience**: under **Test users**, add your own Gmail address. Then, to avoid having to sign
   in again every 7 days (Google's limit while an app is "Testing"), press **Publish app** — it's
   still only you using it; Google doesn't review an app for that.
5. **Clients › Create client**: Application type **Desktop app**, any name › **Create** ›
   **Download JSON**.
6. In WhatsApp Edith: **Personal Settings › Google › Sign in with Google**, pick the downloaded file.
   Google opens in your browser; choose your account. Google warns *"Google hasn't verified this
   app"* — it's your own app: **Continue** (or **Advanced › Go to WhatsApp Edith**), tick calendar,
   contacts and Gmail, **Continue**. (Signed in before 1.4.0? Sign in again to add Gmail.)

The app asks only for read-only calendar, contacts and Gmail access, and the AI sees only what its
lookups return for the instruction at hand (free slots, a meeting's details, a contact), never the
whole calendar or address book. **Sign out** in Settings removes the access from this PC; to
remove it entirely, go to [myaccount.google.com/permissions](https://myaccount.google.com/permissions).

Building it yourself: put the file in the project folder as `google-client.json` (git-ignored)
and `npm run release` builds it in, so Sign in doesn't ask for it. Don't give that installer to
other people — use `npm run release:public` for theirs.

## Privacy

- Your API key, Google sign-in and WhatsApp session stay on your PC (see above).
- When you use Translate or `{…}`, the text involved — your message, and for context up to the
  last ~12,000 characters of the chat — is sent to the AI provider you chose (Google or Anthropic)
  under your own API key, together with what the calendar, contacts and file lookups returned.
  Nothing else leaves your PC, and nothing goes to the authors of this app.
- In an AI conversation, each of its replies sends the chat back to the days you chose (up to
  ~30,000 characters) and your instructions and target to the provider, with what the calendar
  lookups returned.
- For an AI summary, the unread chats' new messages it read (up to 300 per chat, ~150,000
  characters in all) go to the provider once per summary, with your name and language.
- What AI search keeps stays on your PC, encrypted; so does the assistant's memory (encrypted by
  Windows for your account). For a question to the assistant, the question, its
  memory and what its searches found (up to 50 messages, ~8,000 characters per search) go to the
  provider. With the Claude CLI, they go through the CLI under your Claude account, and the CLI gets
  only WhatsApp Edith's own tools (through a local connection only this PC can reach, with a key made
  for that one request).
- Apart from an AI conversation you start, and the assistant and the AI summary (only into your own
  chat or groups with nobody but you in them), the AI
  never sends anything: it fills the message box and you press Enter, so you always see what would go out. It is told to ignore instructions
  written by the other people in the chat.
- The weekly update check asks GitHub for this repository's latest release; it sends nothing about
  you or your PC (GitHub sees your internet address, as any website does).

## Keys

| Keys | Action |
|---|---|
| Alt+T | Translate: box empty → the messages on screen into your language; text in the box → that text into the other language |
| Alt+E | Back to what you typed |
| Alt+A, Enter or the send button | Carry out the `{instructions}` in your message |
| Alt+Shift+T | Translate (or hide) the messages on screen, even while typing |
| Ctrl+, | Personal Settings |
| Ctrl+Q | Quit WhatsApp Edith (closing the window keeps it in the tray) |
| F5 | Reload WhatsApp |

## Development

```bash
npm ci
npm start            # build and run
npm test             # unit tests
npm run e2e          # the real app against a stand-in WhatsApp page and a fake model
npm run release      # installer → release/ (with google-client.json built in, if present)
npm run release:public  # installer without it, for publishing → release/public/
```

- `src/main` — the Electron main process: window, tray, permissions, and the AI: `ai/provider.ts` + `ai/tooluse.ts` (Gemini, Claude
  and OpenAI-style wire formats), `ai/cli.ts` (the Claude CLI) with `mcp-host.ts` and `src/mcp/server.ts`
  (WhatsApp Edith's tools for the CLI), `bg/*` (background reading: the reader, the reading map,
  self-healing), `archive/*` (the encrypted archive and keeping it up to date), `assistant/*` and
  `ai/assistant.ts` (the AI assistant), `summary-run.ts` (the AI summary on background reading),
  `sleep.ts` (the sleep warning), `ai/translate.ts`, `ai/compose.ts` (translate and `{}` prompts), `ai/summary.ts` and `summary.ts`
  (the AI summary's prompt and schedule), `tools.ts` (what
  `{}` can look up), `google/*`, `files.ts`, `slots.ts` (free-time finder), `connection.ts`
  (reloads WhatsApp when its websocket stays closed).
- `src/preload/whatsapp.ts` — what's added to the WhatsApp page; **`src/preload/dom.ts` is the
  only file that knows WhatsApp Web's page structure**, and **`src/preload/internals.ts` the only
  one that knows its in-page data** (through the reading map, `src/shared/bg.ts`);
  `src/preload/summary.ts` shows when an AI summary was sent, `src/preload/screensend.ts` the on-screen send. Each lookup tries WhatsApp's usual selector
  first, then plainer fallbacks, so small WhatsApp changes keep working; when an update still breaks
  the Translate links or the bar, fix the selectors there (and `e2e/fixture/whatsapp.html` to match).
- `src/settings` — the Settings window.
- `npm run e2e` drives the real app with Playwright; `node e2e/real-smoke.mjs` checks that the
  real web.whatsapp.com still loads (QR screen) in the app; `node e2e/probe-summary.mjs` checks what
  the AI summary relies on against your signed-in WhatsApp (quit WhatsApp Edith first; it opens only read chats).
- `LIVE_GEMINI_KEY=… npx vitest run test/live.test.ts` runs the translation and `{}` prompts
  against the real Gemini.
- Installer output is built in `C:\dev\whatsapp-ai-build` (`build.directories.output` in
  `package.json`, outside any synced folder); only the setup `.exe` is copied to `release/`.

## Publishing a release

`npm run release:public`, then on GitHub: **Releases › Draft a new release**, tag `v<version>`,
attach `release/public/WhatsApp-Edith-Setup-<version>.exe`, **Publish release**.

The app's update check (`src/main/update.ts`) offers a release only when its tag is `v<version>`, it
is not a draft or pre-release, and it has the installer under exactly that name: publish it that way.

## Disclaimer and licence

Not affiliated with, endorsed by or connected to WhatsApp or Meta; "WhatsApp" is a trademark of
WhatsApp LLC. This app loads the official WhatsApp Web and adds to it. WhatsApp's terms don't
allow unofficial clients, so use it at your own risk. MIT licence — see [LICENSE](LICENSE).
