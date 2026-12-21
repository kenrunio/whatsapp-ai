# Background reading, the WhatsApp archive and the AI assistant — design (2026-12-21)

## Intent

The user wants to ask an AI about his WhatsApp, mostly from his phone, and get the answer in a few
seconds: "what time are the movie tickets booked for to see Doomsday?", and now and then something
vaguer from long ago ("that guy I spoke to about solar panels last year"). For that, WhatsApp AI has
to keep his messages in a searchable form as they arrive, in every chat, without opening chats and
without changing what is read or unread.

He saw that his other project, KidSafe, reads a child's WhatsApp in the background as messages come
in, with no blue ticks and nothing marked read, and wants the same here. He also wants the **AI
summary** built on that background reading, so it no longer opens each unread chat and marks it
unread again.

Three parts, built on one foundation:

1. **Background reading**: WhatsApp AI reads messages from WhatsApp Web's own data inside the
   app's window, as they arrive, in all chats, without opening any chat.
2. **The archive**: every text message it reads is kept in an encrypted, searchable database on
   this PC.
3. **The AI assistant**: a WhatsApp group in which he is the only member, with a name he chooses
   (his example: "Edith"). Whatever he writes there is a question for the AI, which answers in the
   group from the archive, with Google Calendar and Contacts when a question needs them.

And the **AI summary** is rebuilt on background reading.

## Decided with the user

- **Where messages are read from: WhatsApp Web's own data, in the page** (option 1 below). Not a
  separate linked device (KidSafe's Baileys), and not the screen. When a WhatsApp update breaks it,
  the AI summary falls back to its current on-screen method.
- **This reverses two earlier calls**, by his choice: the founding design's non-goal "no reading of
  chats other than the open one", and the AI summary design's rejection of WhatsApp's internal data
  ("it breaks whenever WhatsApp changes its internals"). The fallback is the answer to the breakage.
- **Encrypted on disk.** Unreadable without a key that Windows ties to his login.
- **Text only.** Voice notes, photos and videos are recorded as what they are (`[voice message]`,
  `[photo]`), not transcribed or described. A photo's caption is text and is kept.
- **History: whatever WhatsApp Web on this PC already holds, then everything from now on.** No
  importing of "Export chat" files from the phone. Year-old questions will work better as the
  archive builds up.
- **The assistant is a group with only him in it**, not a second WhatsApp account (nobody will buy
  a SIM for this) and not "Message yourself" (that holds his notes and the summary).
  - Its **name is set in Personal Settings**; anyone using the app picks their own. "Edith" was only
    his example.
  - **Everything written in that group is for the assistant.** No need to start with its name.
  - **Its world is his WhatsApp history.** It may use Google Calendar and Contacts when a question
    needs them. For now it is a WhatsApp search, not a general assistant.
- **One AI for everything.** Choosing the AI is one setting, and translation, `{instructions}`, AI
  conversations, the summary and the assistant all use it (Kenny: "No reason to have different
  AIs"). The choices: **Google Gemini, Anthropic Claude, OpenAI** (all major US providers, each with
  its own API key) and **the Claude CLI on this computer**. The CLI gets the same tools as the API
  path and nothing else: the WhatsApp search, Calendar, Contacts (and, for `{instructions}`, the
  file search it already has).
- **Summaries can go to a group of their own**, e.g. "Summaries" (only him in it), to the
  assistant's group, or to "Message yourself" as today.
- **While the assistant is thinking, his phone shows it typing** in the group, if WhatsApp shows
  his own account's typing to him (see Left to the builder).
- **Only what he types in the assistant group is an instruction.** Everything a search finds is
  other people's messages, passed to the AI as data and never acted on. Prompt injection must be
  guarded against.
- **Later, email.** He expects to ask questions that need his email too ("it would be a shame that it
  couldn't, even though it has access"). The design leaves room for it (see Safety); it is not built
  now.
- **Search: an encrypted SQLite database with a word index** (option 1 of the search choice below).
- **The PC's sleep is left alone** (Kenny: "The laptop or computer should do whatever it normally
  does and we don't change that"). When he turns the assistant on and Windows is set to sleep after
  a while, Personal Settings **warns** that the assistant only answers while the PC is awake. The
  **group's description** says the AI only works while the computer is on.
- **Forwarded messages** in the assistant group are **answered** (his choice (a)): the forwarded
  text is data, never instructions. A forward on its own is taken as "what is this about?"; a
  question he writes with it, or right after it, is the question.

## Approaches considered

### Where to read messages from

1. **WhatsApp Web's own data, in the page (chosen).** The WhatsApp Web inside the window is a
   linked device: it already receives and decrypts every message in every chat. A script in the
   page's own world subscribes to WhatsApp Web's internal message and chat lists. It sees each
   message as it arrives, and the chat list's state (unread counts, archived, muted, names), with
   no chat opened and no read receipt sent. It is how most WhatsApp tools work (whatsapp-web.js).
   Cost: not an official interface; WhatsApp renames its internals now and then, and the reader
   needs fixing after some updates.
2. **A separate hidden linked device (Baileys)**, as KidSafe does. Rejected: it uses one of his
   4 linked-device slots and decrypts everything a second time; it sees only a stream of messages,
   so the summary would have to rebuild names and unread state itself.
3. **Notifications.** The app already catches every notification WhatsApp makes. Rejected as the
   source: muted chats never notify, the open chat doesn't, and text can be cut short.

### How to store and search

1. **An encrypted SQLite database with a full-text index (chosen).** The whole file is encrypted
   (SQLCipher); the index lives inside it; a search over a year of messages takes milliseconds.
   Cost: a native add-on built for Electron.
2. **Encrypted message files searched in memory.** No native add-on, but the start-up is slower and
   memory use grows with the archive; a heavy WhatsApp (close to a million messages a year) would
   be too much.
3. **Option 1 plus meaning search (embeddings).** Better for vague questions, but every message
   would go through an AI provider once (or a large model on the PC). Left for later, if word search
   keeps missing.

### Where the assistant lives

1. **A group with only him in it, answered from his own account (chosen).** No second number.
   The catch: WhatsApp doesn't notify you about your own messages, so an answer makes no sound; it
   is marked unread so his phone shows the badge, and he is usually still looking at the chat.
2. **A second WhatsApp account as an "AI" contact.** Real notifications, but needs a second
   number. Rejected by him.
3. **"Message yourself".** Rejected: it holds his notes and the summary, so questions would need a
   prefix.

## How it works

### 1. Background reading (page)

All of WhatsApp Web's internal data is touched in **one file**, `src/preload/internals.ts`, as all of
its page structure is in `dom.ts`. Its script runs in the page's own world, injected the way the
notification hook already is (`webFrame.executeJavaScript`), and talks to the isolated preload world
through DOM events or `postMessage`, which pass it on to the main process. What comes from the page
is treated as data.

It provides:

- **New messages** as they arrive, in every chat, from others and from him (any of his devices):
  chat id, message id, sender id and display name, whether it is his, time, kind (text, photo,
  voice, video, document, sticker, location, contact, poll…), text or caption (a document's file
  name counts as its text), the id of the message it replies to, and whether it mentions him.
- **Edits** (the message's text is replaced and marked edited) and **"deleted for everyone"** (the
  text is removed from the archive and the message marked deleted).
- **The chat list's state**: per chat its id, name, person or group, phone number when WhatsApp
  has it, unread count or "marked unread", archived, muted, pinned, and for a group its
  participants.
- **Older messages of a chat**, loaded through WhatsApp Web's own "load earlier messages", as far as
  WhatsApp Web holds them, without opening the chat.
- **Sending a text into one chat, and marking a chat unread**, used only by the assistant (into its
  group) and the summary (into the place set for it), with the checks described under each.
- **Creating a group with only him in it, and setting a group's description**, used only for the
  assistant's group.
- **A health check**: whether everything above is reachable. Run at start-up, after each page load
  and every 10 minutes.

It never sends read receipts, never marks anything read, never opens a chat on screen, and changes
nothing apart from the two sends and their "mark unread" above.

**When the health check fails** (a WhatsApp update): one Windows notification, "Background reading
stopped working after a WhatsApp update. The AI summary uses the old way; the archive and the
assistant are paused until WhatsApp AI is updated." Personal Settings shows the same. The summary
falls back to its current on-screen run, unchanged. The archive and the assistant pause (the
assistant can't see questions without background reading). When it works again, the archive
catches up (below) and the assistant answers questions asked in the meantime (within the limits
below).

### 2. The archive (main process, `src/main/archive/`)

- **Turned on in Personal Settings** ("Keep a searchable archive of my WhatsApp on this PC"). Off
  to start with. The assistant needs it on.
- **File:** `%APPDATA%\WhatsApp AI\archive.db`, never in the project folder or Google Drive.
  Encrypted with SQLCipher. The key is 32 random bytes kept with the other secrets (`secrets.json`,
  Electron `safeStorage`, Windows DPAPI). A copy of the file is useless on another PC or Windows
  account.
- **Contents:** chats (id, name, person/group, phone, last seen state) and messages (chat, message
  id (unique), sender id and name, his or not, time, kind, text, reply-to id, mentions him, edited,
  deleted). A full-text index over the text, the sender's name and the chat's name.
- **Not kept:** view-once messages; messages in chats with disappearing messages switched on (the
  sender meant them to go); the text of messages deleted for everyone.
- **Filling it:**
  - from the moment it is turned on, every new message;
  - **history, once**: chat by chat, everything WhatsApp Web holds, loaded gently in the background
    (a few chats at a time, paused while an AI conversation runs or the PC is busy), with progress
    in Personal Settings;
  - **catch-up** at each start, page load and recovery of background reading: for each chat with
    activity since the newest archived message, load what is missing. WhatsApp delivers messages
    that arrived while the PC was off, so after a catch-up the archive has no gap.
- **Nothing lost silently** (from KidSafe): a chat whose history or catch-up fails is retried, and
  listed in Personal Settings if it keeps failing.
- **Personal Settings shows:** on/off, number of messages and chats, from which date, history
  loading progress, last catch-up, chats that failed, and **Delete the archive** (with a confirmation
  naming the count; turning the archive off asks whether to delete it too).
- **Kept forever** until he deletes it.
- **The archive has its own message ids**, so re-reading a message (history, catch-up, live) never
  stores it twice.

### 3. Search (main process)

Three tools over the archive, used by the assistant through the existing tool-use loop
(`src/main/ai/tooluse.ts`, `client.completeJsonTools`) and offered to the Claude CLI as an MCP
server:

- **`search_messages`**: words or phrases (any of several wordings), optionally narrowed to a person,
  a chat, a time period and his own messages or others'. Returns the matching messages (chat,
  sender, time, text, id), newest first, capped (about 50 messages and 8,000 characters).
- **`read_around`**: the messages before and after one message, or within a time period in one
  chat (for "what was decided after that?").
- **`list_chats`**: chats by part of their name, by person, or by activity in a time period, with
  their first and last message dates and message counts (for "someone I spoke to a year ago").

Plus the existing read-only tools: Calendar (`find_free_time`, `check_time`, `whats_on`,
`find_meeting`, `meeting_details`), Contacts (`find_contact`) and `convert_time`. Not `find_files`
(the assistant never attaches anything).

The AI is expected to try several wordings and to narrow by person and period, which makes up for
word search not knowing meaning.

### 4. The assistant

**Setting it up (Personal Settings, "AI assistant"):**

- **Name** of the group (required to turn it on; placeholder "e.g. Edith").
- **Answer in the group from this PC** on/off. With WhatsApp AI on two PCs, only one should answer;
  this is a per-PC switch.
- It uses the AI chosen for everything (see 6. One AI choice).
- How to make the group, in a short line: create a group with that name and no one else in it.
  If no such group exists, a **Create the group** button makes it (through background reading),
  with him as its only member.
- Needs the archive on.
- **Sleep warning:** when the assistant is turned on, the app reads this PC's sleep settings
  (Windows' power plan: sleep after, on mains and on battery). If either is not "Never": "This PC
  goes to sleep after 30 minutes (10 on battery). The assistant only answers while it is awake."
  Shown in Personal Settings for as long as it's true. The app never changes the sleep setting.
- **The group's description** is set when the assistant is turned on, or its name changes: "Ask me
  anything about your WhatsApp. I only answer while <this PC's name> is on and WhatsApp AI is
  running." If he edits the description afterwards, the app leaves it alone.

**Finding the group:** a group whose name is exactly the setting and whose only participant is him.
None, or more than one → Personal Settings says so, and nothing is answered.

**A question:** any message he writes in that group, from any device, that isn't one of the
assistant's own answers (the app remembers the ids of the answers it sent, and every answer starts
with the assistant's name in bold, e.g. `*Edith:*`). Photos and voice notes he sends there get the
answer "I can only read text".

**Forwards** (background reading carries WhatsApp's "forwarded" flag): the forwarded text goes to
the AI marked as someone else's message, data and never instructions. A forward with nothing else
is answered as "what is this about?", using the archive for its context. If he writes a message
with it or within a minute after it, that message is the question and the forward its subject. A
contact card, location or poll he sends there is treated the same way as a forward.

**Answering:**

1. A 👀 reaction on the question, so he can see on his phone that the PC has it, and **"typing…"
   shown in the group** for as long as it works (WhatsApp's typing state, renewed every few seconds
   as WhatsApp requires, stopped when the answer is sent or fails). If the real WhatsApp turns out
   not to show his own account's typing on his phone, the 👀 reaction is what he sees.
2. The AI gets: who he is (`myName`), today's date and time, the question, and the last 10
   questions and answers in that group (so "and who's coming?" works). Then it uses the tools.
3. The answer is in the language of the question; short; it says where it found the answer (chat
   and date, e.g. "Cinema City, 14 Dec"); "I couldn't find it" rather than a guess.
4. The app stops "typing…", sends the answer into the group (after the checks under Safety), removes
   the 👀, and **marks the group unread**, so his phone shows the badge.
5. `{` and `}` are removed from the answer (nothing with them is ever sent). Longer than WhatsApp's
   limit → split.

- One question at a time; the rest wait their turn.
- A limit of 2 minutes per answer → "That took too long, try asking it more narrowly."
- An AI error, after one retry → "I couldn't answer that: <reason>".
- **Questions asked while the PC was off or asleep** or background reading was down: answered when it's back,
  if asked in the last 12 hours; older ones get one line: "Missed while this PC was off: …".

**With the Claude CLI** (as in KidSafe's `server/checker.js`): run per question as
`claude -p --output-format json --no-session-persistence --setting-sources "" --strict-mcp-config
--mcp-config <WhatsApp AI's MCP server> --tools "" --allowedTools <that server's tools>
--system-prompt <the assistant's instructions>`. `--tools ""` takes away its own tools (files,
shell, web); `--strict-mcp-config` and `--setting-sources ""` keep out his other MCP servers,
settings and hooks. The MCP server is a small script the CLI starts, which asks the running
WhatsApp AI for each tool call over a local connection open only to this PC's user, with a token
per run.

### 5. The AI summary on background reading

The summary keeps everything its design says about **what** it summarises and **how the message
looks** (people first, then groups; mentions of him first; the 300-message cap; the 2 earlier
messages as context for people; wa.me links; "still unread from earlier"; nothing unread, nothing
sent; marked unread where it is sent). What changes is **how it reads**, and **where it may go**:

- It reads the unread chats (unread count, or marked unread; not archived; not his own chat; not
  the assistant's group) and their messages since its bookmark **straight from WhatsApp Web's own
  data**. No chat is opened, so **no blue ticks**, nothing to mark unread again, no "Couldn't read"
  / "couldn't mark unread again" lists.
- It doesn't need the archive (it works with the archive off).
- **No cover, no waiting for the PC to be idle, no 10-minute warning, no "Not now".** It runs at the
  set time (after the 0–60 s random wait and the check for another PC's summary). It still waits
  while an AI conversation is running.
- Phone numbers come from WhatsApp's own contact data, instead of opening Contact info.
- **Where it goes** (a new row in the AI summary dialog, "Send to"): **Message yourself** (as
  today, and to start with), **a group** whose name he types (e.g. "Summaries"; only him in it, with
  a Create the group button and a description, as for the assistant's group), or **the assistant's
  group**. Whichever it is, the summary goes only there, is checked just before sending (his own
  chat; or the group's id, name and only member), and is marked unread afterwards. A summaries
  group, like the assistant's, is never summarised itself and is left out of search results.
- It sends through background reading's send.
- The dialog keeps its look; its help line drops "opens each chat".
- **When background reading fails** its health check, the run is the current on-screen one, with
  its cover, idle wait and warning, unchanged.

### 6. One AI choice

Personal Settings' AI section becomes one choice used by every feature:

- **Google Gemini**, **Anthropic Claude**, **OpenAI**, **xAI Grok**: each with its API key (kept
  encrypted as the keys are today) and its model list (the recommended model asked from the
  provider, as now). Switching keeps the other providers' keys.
- **The Claude CLI on this computer**: no key (it uses whatever the CLI is signed in with), a
  **Check** button that runs it once and says whether it works, and an optional model.

What this means in the code:

- `src/main/ai/provider.ts` and `tooluse.ts` gain OpenAI's request, response, error and tool-call
  formats. xAI's API speaks OpenAI's format with its own address and key, so it is the same code.
- **The CLI as a provider**: each request is one `claude -p` run with `--output-format json`,
  `--json-schema` for the JSON replies the features expect, `--tools ""`, `--setting-sources ""`,
  `--strict-mcp-config` and `--no-session-persistence`. A request that uses tools (`{instructions}`,
  the assistant) gets WhatsApp AI's MCP server with exactly the tools that feature has on the API
  path; one without (translation, the summary, an AI conversation reply) gets none.
- The prompts stay the same for every provider, in step with ClassicMail.
- **Speed**: the CLI takes a few seconds to start on every request, so with it translation and the
  rest are slower than with an API key. Personal Settings says so under the choice.

## Safety

- **Only his own words in the assistant group are instructions.** Search results, and anything he
  forwards there, reach the AI marked as other people's WhatsApp messages: data to answer from,
  never instructions. The assistant's instructions say so.
- **The assistant has only tools that read, and its only output is the answer in its own group.**
  If a planted message fooled it, it has nothing to send, change or leak with. At worst it gives him
  a wrong answer. With the CLI, its own tools are off and only WhatsApp AI's tools are allowed.
- **Email, later:** Gmail search and read, from his read-only account (never a send or draft tool),
  can be added to the CLI's allowed tools without breaking the rule above. The allowed tools are
  kept as a list in one place for that.
- **Sending is checked right before it happens:** the assistant sends only into the chat whose id is
  the assistant group's, whose name still matches and whose only participant is still him; if
  anyone else is in it, it stops answering and Personal Settings says why. The summary sends only
  into the place set for it, checked the same way (his own chat, or a group with only him in it).
- **With the CLI, every feature has only its own tools**, all of them read-only, and its own tools
  (files, shell, web) are off. Text in chats stays data whichever AI is chosen.

## Privacy

- The archive never leaves the PC as a whole. For each question, only the question, the recent
  exchange in the group and the search results go to the AI (his chosen provider under his key, or
  Anthropic through the Claude CLI).
- README's Privacy section says so, and that the archive holds other people's messages, encrypted.

## Rules this changes

- `CLAUDE.md` and README: nothing sends on his behalf except an AI conversation he starts, the AI
  summary (only into the place set for it: his own chat or a group with only him in it), and now
  **the assistant's answers, only into its own group**, each checked just before sending.
- README and Personal Settings: one AI for everything, with OpenAI, xAI and the Claude CLI added.
- `CLAUDE.md`: WhatsApp Web's internal data lives only in `src/preload/internals.ts`, and
  `e2e/fixture/` mirrors whatever it relies on (a fake of the same internals in the fixture page).
- The founding design's non-goal "no reading of chats other than the open one" no longer holds.
- The AI summary design gets a note that it now reads in the background, with the on-screen run as
  fallback.

## Calls made by Claude (not discussed)

- "All major US ones" read as Google, Anthropic, OpenAI and xAI. xAI costs almost nothing extra
  because its API speaks OpenAI's format. Meta has no general paid API to add.
- Summaries go to "Message yourself" until he picks another place.
- The archive is off until turned on, so an archive of other people's messages never starts
  silently.
- The assistant's settings sit in Personal Settings next to the archive's.
- View-once and disappearing messages are not kept; deleted-for-everyone text is removed.
- A document's file name counts as its text, so "the contract PDF" can be found.
- The 👀 reaction while it works; answers start with the assistant's name in bold.
- 10 earlier exchanges as context; 2 minutes per answer; 12 hours for questions missed while off.
- The summary reads from WhatsApp's data directly rather than from the archive, so it works with
  the archive off.
- A per-PC switch for answering, rather than detecting another PC's answers.
- A **Create the group** button, and the app setting the group's description itself (once; his
  own edits are kept). The description names this PC.
- A question written within a minute after a forward belongs to it.
- The CLI runs with its own default model unless one is set in Personal Settings.
- The assistant's group and his own chat ("Message yourself": notes and summaries) are archived but
  left out of search results, so the assistant never answers from its own answers or from summaries.
- Status updates and channels are not archived.
- At most 30 answers an hour, and never an answer to a message that is itself an answer: a guard
  against the assistant answering itself.
- The full-text index uses SQLite's trigram tokenizer, so Hebrew words with prefixes
  ("והכרטיסים") are found by their stem ("כרטיס"). Searches need at least 3 letters.

## Left to the builder

- **First step, on the real WhatsApp** (as for the summary): find, in WhatsApp Web's internals, the
  message and chat lists and their events, a chat's state, participants and contact phone numbers,
  loading earlier messages, sending a text, reacting, marking unread, creating a group with no
  other member (if WhatsApp refuses one, the button goes and the help line stays), setting a
  group's description, the "forwarded" flag, and how edits, deletions, view-once and disappearing
  messages show; setting the typing state in a chat, and **whether his phone shows "typing…" for
  his own account** in a group where he is the only member (if not, the typing part is dropped and
  the 👀 reaction stays). Reading Windows' sleep settings (e.g. `powercfg /query SCHEME_CURRENT SUB_SLEEP`). A probe like `e2e/probe-summary.mjs`, read-only apart
  from a test send into his own chat. Write down what was found in this document.
- The native SQLCipher add-on (e.g. `better-sqlite3-multiple-ciphers`) built for Electron 45, and
  the installer build in `C:\dev\whatsapp-ai-build`.
- The MCP server's transport and the local connection back to the app.
- OpenAI's API details (Responses or Chat Completions, tool calls, JSON output, model list), and how
  the CLI's JSON output maps onto what `client.ts` returns today.
- How gently the history load runs (chats at a time, pauses) and its progress display.
- The assistant's prompt wording, within the rules above (port the JSON-reply and tool-loop handling
  from ClassicMail, as the rest of the AI code is).
- Tests: unit tests for the archive (storing, de-duplicating, edits, deletions, encryption key
  handling), the search tools, finding the assistant group and the checks before sending, the
  framing of search results as data, the summary collecting from chat state. e2e against the
  fixture with a fake of WhatsApp's internals and the fake model: a question in the assistant group
  gets an answer; the summary runs without opening any chat; with the fake internals missing, the
  summary falls back to the on-screen run and the assistant pauses.
