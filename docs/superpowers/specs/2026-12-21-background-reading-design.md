# Background reading, the WhatsApp archive and the AI assistant — design (2026-12-21)

Approved by Kenny on 21 December 2026 ("Ok build and generate an install file when you are done").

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
  separate linked device (KidSafe's Baileys), and not the screen.
- **When a WhatsApp update breaks it, it heals itself** rather than falling back to the screen
  (Kenny: "this could be self healing upon failure or change by WhatsApp rather than use the screen
  as backup"). A marker message is sent, found in WhatsApp's data, and the AI works out where the
  fields now are; the result is a stored **reading map**, checked before it is trusted (section 6).
- **This reverses two earlier calls**, by his choice: the founding design's non-goal "no reading of
  chats other than the open one", and the AI summary design's rejection of WhatsApp's internal data
  ("it breaks whenever WhatsApp changes its internals"). Self-healing is the answer to the breakage.
- **Encrypted on disk.** Unreadable without a key that Windows ties to his login.
- **Text only.** Voice notes, photos and videos are recorded as what they are (`[voice message]`,
  `[photo]`), not transcribed or described. A photo's caption is text and is kept.
- **History: whatever WhatsApp Web on this PC already holds, then everything from now on.** No
  importing of "Export chat" files from the phone. Year-old questions will work better as the
  archive builds up.
- **The assistant is a group with only him in it**, not a second WhatsApp account (nobody will buy
  a SIM for this) and not "Message yourself" (that holds his notes and the summary).
  - Its **name is set in Personal Settings**; anyone using the app picks their own. "Edith" was only
    his example. **Its name is the group's name**: it knows it is called that and calls itself that.
  - **It has a memory** it keeps between questions: what he tells it to remember, and what it works
    out itself (section 4).
  - **Everything written in that group is for the assistant.** No need to start with its name.
  - **Its world is his WhatsApp history.** It may use Google Calendar and Contacts when a question
    needs them. For now it is a WhatsApp search, not a general assistant.
- **One AI for everything.** Choosing the AI is one setting, and translation, `{instructions}`, AI
  conversations, the summary and the assistant all use it (Kenny: "No reason to have different
  AIs"). The choices: **Google Gemini, Anthropic Claude, OpenAI** (all major US providers, each with
  its own API key) and **the Claude CLI on this computer**. The CLI gets the same tools as the API
  path and nothing else: the WhatsApp search, Calendar, Contacts (and, for `{instructions}`, the
  file search it already has).
- **Summaries go to a group**: a group of their own, e.g. "Summaries" (only him in it), or the
  assistant's group. **No longer to "Message yourself"** (Kenny: "Summaries remove from message
  yourself").
- **While the assistant is thinking, his phone shows WhatsApp's typing indicator** (the three
  moving dots in a bubble) in the group, if WhatsApp shows his own account's typing to him (see Left
  to the builder).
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

It never sends read receipts, never marks anything read, never opens a chat on screen (except the
send fallback in section 6), and changes
nothing apart from the two sends and their "mark unread" above.

**When the health check fails** (a WhatsApp update): the archive, the assistant and the summary
pause, and **self-healing** runs (section 6). If it succeeds, reading carries on with the new map,
the archive catches up (below), the assistant answers questions asked in the meantime (within the
limits below) and a summary that was due runs. If it fails: one Windows notification, "Background
reading stopped working after a WhatsApp update and couldn't fix itself. The archive, the assistant
and the AI summary are paused until WhatsApp AI is updated." Personal Settings shows the same.

The fields it reads (which property holds a message's text, sender, time…) come from the **reading
map**, not from names written into the code, so a new map changes them without a new version.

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

- **Name** of the group (required to turn it on; placeholder "e.g. Edith"). This is also the
  assistant's own name.
- **Answer in the group from this PC** on/off. With WhatsApp AI on two PCs, only one should answer;
  this is a per-PC switch.
- It uses the AI chosen for everything (see 7. One AI choice).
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
None, or more than one → Personal Settings says so, and nothing is answered. Once found, the app
remembers the group's id: if he renames the group (on the phone or here), the assistant takes the
new name and the setting follows.

**Its name:** the assistant knows it is called by the group's name, calls itself that, and starts
each answer with it in bold (`*Edith:*`).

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

1. A 👀 reaction on the question, so he can see on his phone that the PC has it, and **WhatsApp's
   typing indicator** in the group (the three moving dots in a bubble) for as long as it works
   (WhatsApp's typing state, renewed every few seconds as WhatsApp requires, stopped when the answer
   is sent or fails). If the real WhatsApp turns out not to show his own account's typing on his
   phone, the 👀 reaction is what he sees.
2. The AI gets: its name, who he is (`myName`), today's date and time, its memory (below), the
   question, and the last 10 questions and answers in that group (so "and who's coming?" works).
   Then it uses the tools.
3. The answer is in the language of the question; short; it says where it found the answer (chat
   and date, e.g. "Cinema City, 14 Dec"); "I couldn't find it" rather than a guess.
4. The app stops the typing indicator, sends the answer into the group (after the checks under Safety), removes
   the 👀, and **marks the group unread**, so his phone shows the badge.
5. `{` and `}` are removed from the answer (nothing with them is ever sent). Longer than WhatsApp's
   limit → split.

- One question at a time; the rest wait their turn.
- A limit of 2 minutes per answer → "That took too long, try asking it more narrowly."
- An AI error, after one retry → "I couldn't answer that: <reason>".
- **Questions asked while the PC was off or asleep** or background reading was down: answered when it's back,
  if asked in the last 12 hours; older ones get one line: "Missed while this PC was off: …".

**Memory.** The assistant keeps notes between questions, in the archive (encrypted with it):

- **What he tells it**: "remember that Sara is my wife", "I prefer short answers". Kept as his
  words, and used as his instructions in every later answer.
- **What it works out itself**: e.g. "the solar panel guy is Moshe Cohen (chat 'Moshe Solar',
  March 2026)", after a search found it. Kept marked **learned**, as a fact found in other people's
  messages: data, never an instruction.
- Two tools: `remember` (a note, and whether he asked for it or it was learned) and `forget`. A
  note marked "he asked" is accepted only when his own message in this turn asks for it; otherwise
  the app stores it as learned.
- **Nothing is saved silently**: an answer that saved or removed a note ends with "📝 Remembered:
  …" / "🗑 Forgotten: …". "What do you remember?" lists the notes. Personal Settings lists them too,
  to edit or delete.
- All notes go to the AI with each question (at most about 200 notes / 20,000 characters; past that
  the oldest learned notes are dropped first, and Personal Settings says so).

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
- **Where it goes** (a new row in the AI summary dialog, "Send to"): **a group** whose name he types
  ("Summaries" to start with; only him in it, with a Create the group button and a description, as
  for the assistant's group, remembered by id so a rename follows), or **the assistant's group**.
  **Not "Message yourself" any more.** The summary goes only there, is checked just before sending
  (the group's id, name and only member), and is marked unread afterwards. Until that group exists,
  the dialog says so and a run ends with "No summaries group" in Last summary. A summaries group,
  like the assistant's, is never summarised itself and is left out of search results.
- The check for another PC's summary looks at the newest message in that group.
- It sends through background reading's send.
- The dialog keeps its look; its help line drops "opens each chat".
- **When background reading fails**, the summary waits for self-healing (section 6); if that fails
  too, the run ends with "Background reading needs an update" in Last summary. The on-screen run
  (cover, idle wait, warning, opening chats) is **retired**; `dom.ts` keeps only what the on-screen
  send fallback (section 6) needs.

### 6. Self-healing

When the health check fails, WhatsApp AI works out again where WhatsApp keeps what it reads,
instead of using the screen.

1. **Marker message.** The app sends a marker into the assistant's group (or, without one, the
   summaries group), e.g. "🔧 Checking WhatsApp's format (automatic) · 7Q2K9", with a random code.
   If the internal send is what broke, it is sent on screen (below). It knows the marker's exact
   text, chat, sender (him) and time.
2. **Find it.** Fixed code in the page walks WhatsApp Web's module registry and the objects its
   modules expose, looking for collections that hold an object whose text equals the marker. It
   collects the shape of that message object and of its chat (property names, types and sample
   values, his and the chat's ids), and the modules that hold the message and chat collections.
3. **The AI works out the map.** It gets those shapes and the list of fields the reader needs (text,
   sender id and name, his or not, time, kind, reply-to, forwarded, mentions, edited, deleted; for
   chats: id, name, group or not, unread count, marked unread, archived, muted, participants,
   phone), and answers with a **reading map**: for each field, a path of property names. Only names:
   **never code**. The fixed reader follows the paths.
4. **Check before trusting.** The new map must read the marker exactly, and read the last few
   hundred archived messages (with the archive off: the chat list's names and unread counts as the
   page shows them) exactly as already known. Pass → the map is stored (versioned, in the archive
   database or settings, with the WhatsApp Web version it was made for), reading resumes, and
   Personal Settings notes "Fixed itself after a WhatsApp update on <date>". Fail → one retry with
   the failures shown to the AI, then paused with the notification in section 1.
5. The marker is deleted afterwards if the delete works; otherwise it stays (only he sees it).

**Self-healing covers reading, not actions.** Sending, marking unread, reacting, the typing
indicator, creating a group and setting a description call WhatsApp's own functions, and guessing
which unknown function sends a message is how one lands in the wrong chat. So these are never
discovered by the AI. If the internal send breaks, **sending falls back to the screen**: open the
target chat, put the text in the box, check the open chat is the right one, press send (as the
summary did until now), then mark it unread. Marking unread, reactions, typing, creating groups and
descriptions are skipped until WhatsApp AI is updated, and Personal Settings says so.

Each self-healing run costs one or two AI calls, made with the AI chosen for everything.

### 7. One AI choice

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
  into the group set for it, checked the same way (its id, its name, him as its only member).
- **Memory can't be steered by other people's messages:** a note counts as his instruction only
  when his own message asked for it; anything else is stored as a learned fact, data only.
- **Self-healing produces only a map of property names, never code**, and only for reading; the
  map is checked against known messages before it is used. Actions are never discovered.
- **With the CLI, every feature has only its own tools**, all of them read-only, and its own tools
  (files, shell, web) are off. Text in chats stays data whichever AI is chosen.

## Privacy

- The archive never leaves the PC as a whole. For each question, only the question, the recent
  exchange in the group and the search results go to the AI (his chosen provider under his key, or
  Anthropic through the Claude CLI).
- README's Privacy section says so, and that the archive holds other people's messages, encrypted.

## Rules this changes

- `CLAUDE.md` and README: nothing sends on his behalf except an AI conversation he starts, the AI
  summary (only into the group set for it, with only him in it), and now
  **the assistant's answers, only into its own group**, each checked just before sending.
- README and Personal Settings: one AI for everything, with OpenAI, xAI and the Claude CLI added.
- `CLAUDE.md`: WhatsApp Web's internal data lives only in `src/preload/internals.ts`, and
  `e2e/fixture/` mirrors whatever it relies on (a fake of the same internals in the fixture page).
- The founding design's non-goal "no reading of chats other than the open one" no longer holds.
- The AI summary design gets a note that it now reads in the background, sends to a group, and
  that its on-screen run is retired (self-healing replaces it).

## Calls made by Claude (not discussed)

- "All major US ones" read as Google, Anthropic, OpenAI and xAI. xAI costs almost nothing extra
  because its API speaks OpenAI's format. Meta has no general paid API to add.
- The summaries group is called "Summaries" to start with; a summary can't be sent until that
  group (or the assistant's group) is chosen and exists.
- Memory: notes "he asked" are his instructions, "learned" notes are data; at most about 200
  notes go with each question; every save or removal is reported in the answer.
- Self-healing sends its marker into the assistant's group, or the summaries group, and deletes it
  afterwards when it can; when the internal send is broken, sending falls back to the screen.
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
- The assistant's group and the summaries group are archived but left out of search results, so
  the assistant never answers from its own answers or from summaries.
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
  messages show; setting the typing state in a chat, and **whether his phone shows the typing
  indicator (three moving dots) for his own account** in a group where he is the only member (if not, the typing part is dropped and
  the 👀 reaction stays). Reading Windows' sleep settings (e.g. `powercfg /query SCHEME_CURRENT SUB_SLEEP`). A probe like `e2e/probe-summary.mjs`, read-only apart
  from a test send into a group with only him in it. Also check that self-healing's search of the
  module registry finds a known message. Write down what was found in this document.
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
  gets an answer; memory is saved and reported; the summary runs without opening any chat and goes
  to the summaries group; with the fake internals' field names changed, self-healing (with the
  fake model answering the map) restores reading; with the fake internal send removed, sending
  falls back to the screen.

## 1.3.1 changes (Kenny, 21 December 2026)

- **The archive is "AI search"**: one switch, "Turn on AI search"; on, every chat is kept and
  searchable. The "left out of the assistant's search" list is gone (too complex).
- **The assistant without AI search** answers general questions (calendar and contacts still
  work) instead of refusing; Personal Settings suggests turning AI search on.
- **One PC**: "Answer from this PC" is gone; the assistant always answers. Two PCs answer twice.
- **Memory is a markdown page** (`src/main/assistant/memory.ts`), encrypted with Windows'
  protection for the app (`assistant-memory.md.enc` in the data folder), shown and edited in a
  dialog in Personal Settings. Parts: About me (his words, given with every question), You asked
  me to remember (his), Noted from your chats (data). 1.3.0's notes move in from the archive once
  it is open. Deleting what AI search kept leaves the memory.
- **The AI summary is set up in Personal Settings**, under the AI assistant (the ⋮ menu item and
  the in-page dialog are gone). It can go to himself (his own chat, "Message yourself"), the
  assistant's group, or a named group of only him. Sending into his own chat reverses the earlier
  "remove Message yourself" decision, at his request.
- **AI search button** (a brain with a magnifying glass) in the chat's top bar right after {AI} (1.3.4; first
  beside New chat): opens the assistant's group
  (WhatsApp's `Cmd.openChatBottom`, else the chat-list row); not set up, it opens Personal
  Settings at the AI or the AI assistant section.
- **Claude CLI**: Settings shows the PowerShell install line (`irm https://claude.ai/install.ps1 | iex`),
  a link to Claude Code's setup guide, and whether claude.exe was found (also in
  `%USERPROFILE%\.local\bin`, before Windows' PATH reaches this app). Models: haiku, sonnet, opus.
- **Models** are listed as soon as a provider is chosen: well-known ones until a key is saved,
  then the provider's own list (providers list models only to key holders).
- **1.3.4**: AI search shows its size on this PC and the history's progress (a bar while reading,
  then when all chats were in); the AI search button moved after {AI} with a brain-and-magnifier icon.
- **1.3.6**: WhatsApp now asks for older messages with `loadEarlierMsgs({ chat })`; the old call failed at
  once and was taken for "no older messages", so the history kept only what WhatsApp Web had in memory
  (about one message a chat). Fixed; a failed load now counts the chat as failed (retried) instead of read;
  the older messages are let go again once stored (about 12 MB a thousand), unless that chat is open; and a
  history marked read by 1.3.5 or earlier is read once more (`history.v2.done`). `e2e/probe-history.mjs`
  checks the call against the real WhatsApp.
- **1.3.6**: the assistant checks its group's members before anything goes to the AI. If someone else is in
  it, the AI isn't asked and one fixed line (no AI, nothing from his WhatsApp), at most every 10 minutes:
  "For security reasons, I can only respond to <his name>. Other people have been added to this group, so I
  can't use it to respond." (Kenny, 21 Dec 2026.) Answers are still checked again just before sending.
- **1.3.7**: the assistant sends "💭 Thinking…" at once (WhatsApp shows him no typing of his own, unlike a
  second account's) and edits that message into the answer (`WAWebSendMessageEditAction.sendMessageEdit`);
  the edit failing, the line is deleted and the answer sent anew. Someone joining while the AI works: the
  line becomes the security line. Answers given without the AI have no thinking line.
- **1.3.8**: 👀 under his question again (Kenny liked it); the thinking line reads "💭 Thinking" and its dots
  come one a second and go again (".", "..", "...", none), each a WhatsApp edit, skipped while one is still
  on its way, stopped if one fails; the answer waits for a dot in flight, so it is always the last edit.
- **1.3.8 (more)**: the assistant's `ai_summary` tool writes the AI summary of everything unread now (no
  bookmarks used or moved, nothing marked read) and that summary is its answer as written; `unread_chats`
  lists the unread chats live (works with AI search off). The history read keeps going until WhatsApp's chat
  list, which fills in at startup, has shown nothing new twice 5 s apart (it once took the list after a
  few chats and marked the history read); `history.v3.done` reads it once more. Probes on his profile set
  `WA_AI_PROBE=1`: the page script only, no archive, answers or summaries. Create the group: WhatsApp loads
  its group-creation code only with the New group flow, so `WAWebNewGroupFlowLoadable.requireBundle()` is
  called first when `WAWebGroupCreateJob.createGroup` isn't there.
- **1.3.9**: his own messages carry `ack` (0 waiting, 1 sent, 2 delivered, 3 read, 4 played; an optional
  reading-map field, so maps saved before stay valid); the assistant's `sent_status` tool gives his last
  messages in a chat with their status. Its answers are in italics line by line (WhatsApp's `_…_`, which his
  phone shows too: a bubble colour would only show in WhatsApp AI), its name still bold; the thinking line
  and the security line stay plain.
- **1.4.0**: the thinking line has no word: "💭" and three dots moving left through a field of eight
  equal-width braille cells (a blank cell is the space, ⠄ the dot; WhatsApp trims spaces, not these), so
  the line keeps its width. In WhatsApp AI the assistant's answers in its group show on the left in the
  received colour (`showAsReceived` in dom.ts; the page gets the assistant's name in PageStatus); his phone
  can't be restyled. Gmail, read-only (`gmail.readonly`, `src/main/google/gmail.ts`): `search_email` (Gmail's
  own search: headers and a snippet) and `read_email` (one email's text, attachments by name only), both
  marked as data; a sign-in from before 1.4.0 lacks the scope (`google.gmail`), and the tools say to sign in
  again. The project's Gmail API has to be enabled in Google Cloud.
- **1.4.1**: the restyling of the assistant's answers checks itself every pass (what it set is recorded per
  element with the earlier inline value), so an answer WhatsApp draws anew after an edit goes left again, and
  it is undone in other chats. `google.gmail` is in the defaults (mergeSettings dropped it, so a sign-in that
  granted Gmail still read "not allowed") and is taken from the scopes Google returns at every token renewal;
  Settings asks for a renewal (at most once a minute) while it shows Gmail as not allowed.
- **1.5.0**: older messages from his phone (probes on 21 Dec 2026: 625 of 1,088 chats had
  `endOfHistoryTransferType` 0; one request brought 49 older messages in under 10 s; WhatsApp's limit for
  desktops is 1,095 days). After the history, `ArchiveSync.phone()` goes through the chats busiest first
  (`messageCounts`), one request at a time: the page's `olderFromPhone` sends
  `WAWebSendNonMessageDataRequest.sendPeerDataOperationRequest(3, { chatId })`, then loads (up to 40 s) what
  arrives and gives only messages older than the chat had; WhatsApp's memory keeps the chat's own messages
  and the oldest 50 (the next load starts there), and `letGo` lets the rest go after the chat. A chat is done
  when the phone has nothing older (`moreOnPhone`, an optional map field) or at 3 years; done chats are kept
  in kv `phone.v1.chats`, so a restart carries on; one the phone didn't answer (or stopped answering) is asked
  again; three such chats in a row: a 10-minute wait. `phone.v1.done` when all are done. Settings shows the
  progress with the history's bar. Self-healing checks a new map against the last 30 days' messages only
  (older ones were let go from WhatsApp's memory).
- **1.5.1**: Personal Settings is in WhatsApp's main menu, just above Log out (found by its Log out item;
  WhatsApp's dropdown items count wherever it draws them). Older messages from the phone go back in layers of
  three months across all chats (`phoneLayers`: the start of each quarter going back from when it began, then
  the 3-year limit; about 13), busiest first in each; a chat already past a layer's date is skipped, one the
  phone has nothing older for drops out (kv `phone.v2.state`: start, layer, done in it, finished; 1.5.0's
  finished chats carry over). Settings: "going back to <month>, chat X of Y · N% overall", the bar filling by
  layer and chat.
- **1.5.2**: 1.5.0 and 1.5.1 marked every chat finished after at most one fetch. WhatsApp's
  `endOfHistoryTransferType` (WAWebChatConstants, Dec 2026) is 0 more on the phone, 1 nothing more, 2 incomplete,
  3 not in the history, 4 an on-demand fetch done but more remain, 5 more but no access, 6 paused; only 0 was read
  as "more", so a chat became "finished" once WhatsApp set 4, and a failed request also counted as finished. On his
  PC 609 chats still said 0 after the pass. Now 0/2/4 are more (sure), 1/5 nothing, 3/6/missing maybe: asked
  once with 15 s to answer, dropped if ignored while the phone answers others. A failed request is asked again.
  kv `phone.v3.*` starts afresh (the v1/v2 lists are wrong). The members check waits up to 8 s for a group just
  made (WhatsApp loads its members a moment later) and, if they still haven't come, says so instead of "someone
  else is in it" (`whoIsIn`: me / others / unknown).
- **1.5.3**: 1.5.2 was wrong about 4. WhatsApp's own "get older messages" link (WAWebConversationLoadMoreMessages
  HistorySync) asks only at 0 (and 5 where a gate allows it); at 4 it says to use the phone. Asking 4s and the
  "maybe" chats made requests the phone ignored; WhatsApp counts each unanswered one (10 s,
  `history_sync_on_demand_timeout_ms`) and after 10 in 2 hours (`..._failure_limit`, `..._cooldown_sec` 7200)
  stops sending for 2 hours, dropping requests silently (`historySyncOnDemandRequestsFailureRecord.
  disableRequestSending`, in memory). Now: asks as WhatsApp does, one request a chat at a time, waits 15 s, one
  unanswered request moves on; the brake is read and waited out (Settings: "starts again around HH:MM"). Settings
  › AI search: "Get older messages from your phone" (on by default; off stops, on carries on from where it was),
  and Continue while it waits 10 minutes for the phone. The thinking line: a dash (⠒⠒) sweeping across five spots
  and back, Knight Rider style.
- **1.5.4**: 1.5.0's "all finished" came from the reader's 30 s limit on a call that waited 40 s for the phone
  (the timeout counted as finished). 1.5.3 ended at once on the state 1.5.2 left; a dry run of the same code on
  his data works (first layer: 480 past the date, 421 nothing to ask, 59 to ask). kv `phone.v4.*` starts clean.
  The pass keeps a diary, `phone-pass.log` in the data folder (per chat: rank, kind, result, ms; no names,
  numbers or text; starts again past 2 MB), and `WA_AI_PHONE_DRY=1` runs it without asking the phone or saving
  (`e2e/probe-phone-dry.mjs`). The tick box is left-aligned.
- **1.5.5**: 1.5.4's diary on his PC: the phone answers in about 2 s with up to 50 messages; requests for chats
  with nothing kept on this PC (value 0 all the same) go unanswered, so those chats are no longer asked.
- **1.5.6** (Kenny, 21 December 2026): "Get older messages from your phone" is off by default; ticked, a note
  says it takes a few hours, to keep the phone on with WhatsApp open, and to consider turning off WhatsApp's
  notifications on the phone meanwhile (the phone shows one for each batch). A setting already saved stays.
- **1.5.7** (review of 21 December 2026, ten fixes):
  - Older messages the phone sent too late for a request are no longer lost: each request carries how far back
    the archive goes (`below`), and everything WhatsApp holds that is older comes back.
  - `olderFromPhone` gets a 3-minute limit in the reader (it was cut off at 30 s, as in 1.5.0).
  - The on-screen send (only when WhatsApp's own send is gone) asks main before pressing Send: the open chat's
    id, read from WhatsApp (`activeChat`), must be the group it meant. No yes, nothing sent, the box is emptied.
  - `{AI}` / Translate: if he moved to another chat while the AI worked, nothing is written.
  - A live message carries `ephemeral` when its chat has disappearing messages on at that moment; it isn't kept
    (a new contact not listed yet, or a timer turned on since the list was read).
  - Personal Settings can't be navigated to another page, and its calls are accepted only from settings.html.
  - The assistant starts with AI search off too (its group found, missed questions answered).
  - The history can't run twice at once; `stop()` ends a phone pass that is waiting, and a pass whose archive
    was replaced ends without writing into the new one.
  - A Claude CLI that exits before reading a long prompt is an error shown, not a crash.
  - Checked in WhatsApp's code: its 2-hour brake clears itself by a timer.
- **1.5.8**: the cause of the pass "finishing" at once (1.5.3, and 1.5.7 on its first start): WhatsApp's chat
  list was read while it held 10 of 960 chats, and the pass went through every layer on those. Start-up now
  waits for the list to hold still and to be at least half as long as what is kept (`src/main/bg/settled.ts`);
  the pass itself doesn't start on under half the kept chats and saves nothing if the list never comes. kv
  `phone.v5.*` starts clean (1.5.7 had marked it finished).
- **1.5.9** (Kenny, 21 December 2026):
  - The app is called **WhatsApp Edith**. Its data folder stays `%APPDATA%\\WhatsApp AI` (pinned in
    `src/main/index.ts`), so nothing is lost; the appId and install folder are unchanged.
  - The phone pass goes back as many quarters as he picks: 2 to 12, even, default 4 ("beyond that is not
    really relevant for searching and creates too broad a search space"). kv `phone.v5.done` holds when it
    finished and how many quarters; picking more later carries on from there.
  - The assistant's group gets "AI" after its name when created (so it isn't taken for a person); she
    answers under the group's first name only (Edith AI → Edith). The default name is Edith. No "there is no
    group called…" before a group was ever made.
  - The thinking line: three large O's sweeping through small ones (ooOOOoo), a step every 667 ms.
- **1.5.10** (Kenny, 21 December 2026): the "AI" after the group's name and the first-name-only rule of 1.5.9
  are withdrawn: the group is called what he names the assistant, and she answers under that name; the box's
  default is Edith. A group name WhatsApp hasn't loaded yet reads as the group's number: it is never taken
  as a rename (1.5.9 showed "Answering in the group 1203…"), and with no group linked the app waits for the
  names before suggesting to create one. The quarters box is as wide as two digits.
- **1.5.11** (Kenny, 21 December 2026): Continue is also there during WhatsApp's own pause (10 unanswered
  requests): pressing it starts WhatsApp's count of unanswered requests again (`phoneUnpause`, the same reset
  WhatsApp does itself after two hours) and asks the phone now. Only his press does this; the pass never
  lifts the pause by itself.
  Also: the thinking line has seven dots (three raised, four low; six in 1.5.11–1.5.12), and goes out without them and is edited at
  once, so WhatsApp's "Edited" is there before the dots and they don't jump aside.
  The assistant group's description is Kenny's wording (what she is; she answers only while his computer is
  on and connected), and a group that got the earlier one gets it too.
- **1.5.13**: a group's description was never set on the real WhatsApp: its `setGroupDescription` takes one
  object `{ desc, groupWid, newDescId, prevDescId }` (read from its script, 21 Dec 2026), not four values; the
  failure was swallowed (1.5.12 put the reason in the diary). The fixture now takes the object too.
- **1.5.14** (Kenny, 22 December 2026): **ChatGPT (Codex CLI)** as an AI choice (`src/main/ai/codex.ts`):
  the Codex CLI that the ChatGPT desktop app installs, signed in with his ChatGPT account, one `codex exec`
  per request (ephemeral, none of his Codex settings, an empty folder, read-only). Codex is a coding agent,
  so its own tools are all switched off (`CODEX_OFF`; only the feature names the installed Codex lists, as it
  refuses unknown ones): tried on 0.167 and 0.179, it could neither run a command nor read a file. It gets
  WhatsApp Edith's tools not through MCP (in `exec` an MCP call waits for an approval nobody can give) but
  by asking for them in its JSON reply, run here (`src/main/ai/textloop.ts`); results go back marked as data.
  The oldest codex.exe the desktop app leaves behind (0.130) is refused by OpenAI, so the newest is used.
- **1.5.15** (Kenny, 22 December 2026): the thinking line is the typing-bubble wave, `● • •` → `• ● •` →
  `• • ●` and back, with no 💭 (the cloud with small dots looked faint). It goes out as `• • •` and is
  edited at once, as before.
- **1.5.16** (Kenny, 22 December 2026): Personal Settings is also an icon in WhatsApp's left rail, just
  above Meta AI (no Meta AI: at the rail's end), a copy of one of the rail's own buttons without its tab
  attributes (`railSpot` in dom.ts; the rail's shape was read with `e2e/probe-left-rail.mjs`). **About**
  is the last item of WhatsApp's main menu, under Log out: a window saying what the app is, how to use
  it and what it does not do (`src/settings/about.html`; nothing to press, Escape closes it).
- **1.5.16, Set up Google** (Kenny, 22 December 2026): with no Google client file (the installer for other
  people, `npm run release:public`), Personal Settings shows a five-step guide in place of Sign in: each
  step's button opens its page of Google's console (`GOOGLE_SETUP_LINKS`, opened by number only), and the
  last takes the downloaded file by button or by drop. A file that isn't a "Desktop app" client is refused
  when it is added (`checkClientFile`), not later at sign-in. `WA_AI_NO_GOOGLE_CLIENT` runs a build as the
  public installer does (the end-to-end run). The links are the ones Google's Workspace guides use; the
  combined enable link was not seen working in a signed-in console.
- **1.5.17, older messages from the phone: done** (Kenny, 31 December 2026: "I think this is done 100%, why
  not just say done?!"): the pass had ended with 2 of 538 chats the phone never answered for, and the
  line stayed on "going back to January 2026… 100% overall…" with nothing running. Now, at the end of the
  last layer, up to 3 such chats (or 2% of the layer's chats, if more) are left as they are and the pass
  is done, when the phone has answered for other chats and none of them failed with an error; the done
  line says how many were left. More than that, or a phone that answered nothing: not done, the line says
  how many chats are asked again at the next start (`left` in the progress). The count "chat n of m" no
  longer includes chats that finished earlier in the layer, before a restart.
