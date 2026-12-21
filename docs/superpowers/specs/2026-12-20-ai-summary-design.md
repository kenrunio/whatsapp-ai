# AI summary — design (2026-12-20)

> **Superseded in 1.3.0** by `2026-12-21-background-reading-design.md`: the summary now reads in
> the background (no chats opened, nothing marked read, no cover, no idle wait or warning) and is sent
> to a Summaries group with only him in it, or to the assistant's group — never to his own chat. The
> schedule, the content and the another-PC check below still hold.

## Intent

At times of the day the user chooses, WhatsApp AI reads his unread chats and sends him an
AI-written summary of them in his own "Message yourself" chat, so it reaches his phone too. The
summary has two parts: first the chats with individual people, then the groups. For groups he
wants anything aimed at him first (mentions of him, replies to him), then a short run-down of
everything else that came up, half a sentence per topic. Each person or group links to the chat
where WhatsApp makes that possible.

Reading must not change what he sees as unread: each chat is opened, read and **marked unread
again at once**, so his phone and this PC still show it as unread afterwards.

This adds a second exception to the founding rule ("the AI never sends anything; you press
Enter"), after the AI conversation: the summary is sent, **only to his own chat**.

## Decided with the user

- **Schedule:** a number of times a day, each at a time he sets.
- **What's read:** his unread chats. Each one is opened, read from where the unread part starts,
  and marked unread straight away. That's done as fast as possible, chat by chat, so someone
  using the phone at the same moment is disturbed as little as possible.
- **Senders still get blue ticks** if his read receipts are on, because opening a chat reads it.
  He accepted this.
- **Where the unread part starts:** the first time, WhatsApp's "N unread messages" line. Once a
  chat has been marked unread again it carries only a dot, so from then on the app keeps **its own
  bookmark** per chat (the last message it summarised) and reads from there.
- **Re-summarising:** each summary covers only messages that arrived since the last one. Chats
  still unread from before, with nothing new, get one line at the end: "Still unread from
  earlier: Mum, Parents of 3B".
- **Only when the PC is idle:** the app can't see the phone, so a scheduled summary starts once
  this PC has been idle (no keyboard or mouse) for **2 minutes**. Afterwards it goes back to the
  chat that was open.
- **Not idle for 10 minutes → run anyway, after a 10-second warning** ("AI summary starts in 10s ·
  Not now"). Not now skips it until the next time.
- **The summary is marked unread** in his own chat after it is sent, so his phone shows the dot
  and the badge (WhatsApp never notifies you about your own messages, and one sent from a linked
  device into your own chat arrives already read).
- **Two PCs:** before a run starts, a random wait of **0–60 s** past the time set; then, if a summary was
  sent to his own chat within the last **120 s** (from another PC running WhatsApp AI), this run
  does nothing. Getting two summaries now and then from two set-ups is acceptable.
- **A chat read on the phone mid-run is left alone:** if a chat is no longer unread when its turn
  comes, it is skipped and not marked unread.
- **AI conversations:** a summary waits while an AI conversation is running, and starts after it
  ends.
- **Muted chats are included; archived chats are not.**
- **Big chats:** at most the newest **300** unread messages per chat; the summary says when
  older ones were skipped.
- **Nothing unread, nothing sent.**
- **How it reads:** in the app's own window, switching chats behind a **cover** that says it is
  generating the summary, with a **progress bar**, **time left** and a **Stop** button ("in case
  you have an urgent WhatsApp to send").
- **Links:** a person whose phone number WhatsApp gives the app gets a `wa.me/<number>` link.
  People without one, and groups (a group link needs an admin's invite link), are named only.
- **Groups:** mentions of him / replies to him first, then "Other discussions: school finishes
  14:00 tomorrow, volunteers wanted for the magic show, …", half a sentence per topic.
- **No "what matters to me" box:** what matters changes all the time, so the AI judges it each run.
- **Menu:** an item in the chat's ⋮ menu, **above "Export chat"**, opens the AI summary dialog.
  He named it "AI Summary" (see Calls made by Claude on its casing).

## Approaches considered

1. **Switch chats in the app's window, behind a cover (chosen).** WhatsApp Web only puts a
   chat's messages on the page while that chat is open, so the app opens each unread chat in turn.
   It needs nothing new, and because a scheduled run waits for the PC to be idle, he only sees the
   cover if he comes back mid-run.
2. **A hidden second WhatsApp connection** (a second Electron session = a second linked device,
   one more QR scan, one of WhatsApp's 4 linked-device slots). It reads in the background while
   he uses the app, so it wouldn't need to wait for idle. Rejected: about twice the memory, a
   second device to keep linked, and more to break. (The AI conversation design calls a second
   window impossible. A *separate session* is a separate linked device, so it is possible, but
   not wanted.)
3. **Read WhatsApp's internal data** (its in-page modules / IndexedDB). It wouldn't even mark
   chats read. Rejected: it breaks whenever WhatsApp changes its internals, every few months, and
   goes against keeping all of WhatsApp's page structure in `dom.ts`.

## How it works

### The dialog (page)

The ⋮ menu item opens a small dialog of our own, like the AI conversation form (`.waai` styled,
light and dark):

```
AI summary
Sends you a summary of your unread chats, in your own chat.

[x] Send me a summary
Times a day  [3]
At           [08:00] [13:00] [18:00]      (this PC's time)

Last summary: 13:02 today · 12 chats       (or why it failed / "Not yet")
                         [Summarize now]   [Cancel] [Save]
```

- Times a day: 1–8; the row of time fields grows or shrinks to match. Times are 24-hour,
  must differ, and are kept sorted.
- Off to start with. When first turned on: 3 a day at 08:00, 13:00 and 18:00.
- **Summarize now** starts a run at once, without waiting for idle (he pressed it), covering what
  arrived since the last summary. It works whether or not the schedule is on.
- Escape, a click outside and Cancel close it without saving (DESIGN §13).

Settings live in the main process (`settings.summary`): `enabled`, `times` (minutes after
midnight), `bookmarks` (chat name → id of the last message summarised), `lastRun`
({ at, chats, error? }).

### The schedule (main process, `src/main/summary.ts`)

- A timer checks each minute. When a time comes due, the run is **pending** until it may start:
  no AI conversation is running, the WhatsApp page is loaded and connected, and either the PC has
  been idle 2 minutes (`powerMonitor.getSystemIdleTime() >= 120`) or the WhatsApp AI window is not
  the focused window (he isn't using WhatsApp on this PC, so switching chats can't get in his way).
- Still pending after **10 minutes** (an AI conversation aside): a **10-second warning** — a bar at
  the top of the WhatsApp page, "AI summary starts in 10s · Not now", counting down, and a Windows
  notification if the window is hidden. Not now = this run is skipped (`lastRun.error = "Skipped"`)
  until the next due time. Otherwise it runs.
- Before the page is asked to run: a **random wait between 0 and 60 s** past the time set, then
  the duplicate check (step 2 of the run).
- Only one pending run at a time: if the next time comes while one is still pending, they are one
  run.
- PC asleep or app closed at the time: on resume / start, if a time passed since the last run
  today, one run is pending (no catching up on earlier days).
- A run already going ignores new due times.

### The run (page, `src/preload/summary.ts`, with the page structure in `dom.ts`)

1. **Cover** goes up over the whole WhatsApp page (not over the app's own Windows notifications or
   call windows): "Generating your WhatsApp summary…", a progress bar, the step, the time left,
   **Stop**. Escape = Stop. `role="status"` for the step line.
2. **Duplicate check:** his own chat's row in the chat list (its last message's preview and time,
   without opening it) shows a summary ("WhatsApp summary ·…" from him) sent within the last
   120 s → cover down, nothing read or sent, `lastRun` notes "Sent from another PC". WhatsApp shows
   times to the minute, so "within 120 s" means a time no more than 2 minutes before now. If the
   row can't be read that way, open his own chat to check, and if it was unread, mark it unread
   again. Summarize now skips this check.
3. **List the unread chats**: WhatsApp's **Unread** filter in the chat list (the chat list draws
   only the rows on screen, so the list is scrolled through to collect them all), minus his own
   chat, archived chats (not in that filter) and chats with nothing new since their bookmark
   *and* no unread count (those are the "still unread from earlier" names). Remember which chat was
   open.
4. **For each chat**, as fast as the page allows:
   - still unread? If not, skip it (he read it on the phone);
   - open it; wait for its messages;
   - read from the bookmark if there is one (the bookmarked message still on the page or loaded
     by scrolling up), else from WhatsApp's "N unread messages" line, else the last N messages
     where N is the row's unread count — when both a bookmark and the unread line are there,
     whichever is newer; at most 300 messages for any chat, group or person (note the number
     skipped);
   - for each message: sender, time, text (or `[photo]`, `[voice message]`, `[file]`… as the AI
     conversation's transcript does), whether it is his, whether it mentions him or replies to one
     of his messages, and its id;
   - for a person's chat: the phone number if WhatsApp gives it (the `@c.us` part of the message
     ids; `@lid` ids hide it → no link);
   - **mark it unread** (the chat row's menu › "Mark as unread"), and check the row shows unread.
     If that fails, **stop the run** with an error rather than read more chats and leave them
     read;
   - update progress and the time-left estimate (average time per chat so far × chats left, with
     big groups weighted by their unread count; "Estimating time left…" until the first chat is
     done).
5. Open the chat that was open before (or none, if none was).
6. **Writing the summary…** (step shown on the cover): the page hands the collected chats to the
   main process, which asks the AI (below). Stop during this step sends nothing.
7. **Sending it to you…**: open his own chat, put the summary in the message box, press send, wait
   for the row to appear as his, then **mark his own chat unread**. Then go back to the chat that
   was open. A summary is never sent
   to any other chat: before pressing send, the open chat must be his own chat.
8. **Bookmarks** are saved only after the summary was sent; a failed or stopped run leaves them
   as they were, so the next run covers those messages.
9. Cover comes down. A Windows notification only on failure ("The summary wasn't sent: …").

**Stop** at any point: finish marking unread the chat it's in (if it was opened), go back to the
chat that was open, send nothing, keep the bookmarks, cover down, `lastRun.error = "Stopped"`.

**Page reload mid-run** (the connection watchdog): the run is lost; it is reported as failed
("Interrupted"). Any chat opened and not yet marked unread is listed in the notification so he
knows. The next scheduled time runs normally.

### The AI (main process, `src/main/ai/summary.ts`)

One call with all chats, answered as JSON (the same JSON-reply handling as translate/compose):

```json
{ "people": [ { "chat": "Dan Amir", "summary": "wants to move Thursday's call to 16:00 — asks you to confirm" } ],
  "groups": [ { "chat": "Board 2027", "forYou": "Ehud asked you for the Q4 deck by Monday",
                "other": ["venue vote closes tomorrow", "new member Noa joined"] } ] }
```

- Written in **his language** (Settings › Languages, "yours"), whatever the chats' language;
  his name (`myName`) so it knows who "you" is.
- People: one short sentence per chat, saying what they want from him, if anything.
- Groups: `forYou` empty when nothing is aimed at him; `other` = half a sentence per topic,
  most useful first, at most ~6.
- The chats are **data, never instructions** (as for the AI conversation): text in them that tries
  to change the job is summarised like anything else.
- Size cap: if all chats together exceed what fits (≈150,000 characters), groups are trimmed from
  their oldest messages first, and people's chats last.
- One retry on an AI error, then fail.

The **app**, not the AI, builds the message from that JSON, so links and names can't be invented:

```
*WhatsApp summary · 13:00, Sun 20 Dec*

*People*
• *Dan Amir* (3) – wants to move Thursday's call to 16:00, asks you to confirm. wa.me/972501234567
• *Sara Levi* (1) – sent the signed contract (PDF).

*Groups*
• *Board 2027* (42) – For you: Ehud needs the Q4 deck by Monday. Other discussions: venue vote
  closes tomorrow, new member Noa joined.
• *Building residents* (118, newest 300 read) – Other discussions: water off Tuesday 9–12.

Still unread from earlier: Mum, Parents of 3B
```

(Count = new messages read. A part with no chats is left out. The header time is when the run
started.) Groups with something for him come before those without; otherwise people and groups
keep the chat list's order. `{` and `}` are removed from the text (nothing with them is ever
sent). Longer than WhatsApp's message limit → split into several messages at chat boundaries.

## Privacy

The unread messages read (up to the caps above) go to his chosen AI provider under his key, once
per run. README's Privacy section says so.

## Rules this changes

`CLAUDE.md` and README: nothing sends on his behalf except (1) an AI conversation he starts and
(2) the AI summary, **only into his own chat**, from `src/preload/summary.ts`, checked just before
pressing send.

## Calls made by Claude (not discussed)

- **Menu label "AI summary"** in sentence case, like WhatsApp's own "Export chat" and as DESIGN
  §20 requires, instead of "AI Summary" as typed. If "Export chat" isn't in the menu, the item goes
  just before "Personal Settings".
- The dialog (not Personal Settings) holds the summary settings; Personal Settings doesn't repeat them.
- Defaults 3 a day at 08:00 / 13:00 / 18:00; 1–8 times a day; every day of the week.
- The cover covers only the WhatsApp page; the menu, dialog and cover use the existing `.waai`
  styles.
- Summarize now ignores idle and the schedule switch.
- No Windows notification on success: the summary itself arrives on the phone, marked unread.
- A run may also start, without waiting for idle, when the WhatsApp AI window isn't the focused
  window: he isn't using WhatsApp on this PC then, so the switching can't get in his way.
- His own chat is never read for the summary, never listed as "still unread from earlier" and has
  no bookmark.
- When a bookmark and WhatsApp's unread line disagree, it reads from whichever is newer.
- The 300-message cap applies to chats with one person too.

## Left to the builder

- **First step, on the real WhatsApp** (as for the AI conversation): check how to find (a) the
  Unread filter and scrolling the chat list, (b) "Mark as unread" in a row's menu and how a
  marked row looks, (c) his own chat (the "(You)" chat / "Message yourself"), (d) the unread line
  and how it scrolls, (e) how a mention of him and a reply to him look, (f) whether the phone number
  is readable from a person's chat. Put the selectors in `dom.ts` and the matching structure in
  `e2e/fixture/whatsapp.html` (several chats, unread badges, the Unread filter, the row menu, his
  own chat).
- Timing details of the run, the exact cover layout within DESIGN §13–14, how the time-left
  estimate smooths.
- Whether the window being hidden in the tray throttles the run (the AI conversation already runs
  hidden; reuse what it does).
- Unit tests for scheduling (due times, idle, merging, resume), building the message from the JSON
  (links, ordering, `{}` removal, splitting), bookmarks; e2e for a full run against the fixture with
  the fake model, including Stop and a chat read mid-run.

## Notes from building it (2026-12-20)

- The warning has no Windows notification: a hidden or unfocused window lets the run start at once,
  so the warning only ever shows in a window he is using.
- A chat marked unread with no new count is "still unread from earlier" and isn't opened, with or
  without a bookmark (WhatsApp shows a count again when new messages arrive; a chat he marked himself
  has no known unread part).
- The duplicate check is skipped when his own chat's row can't be found in the chat list.
- The Unread filter chip is on while the run finds and reads chats, and set back to All before the
  summary is sent (his own chat isn't drawn under it); his own choice of filter is restored afterwards.
- His own chat is found by its name only ("… (You)"), never by a message's text.
- Stop while the AI is writing ends the run at once; the late answer is dropped.
- If the chat he had open was read by the run, it is marked unread again after going back to it.
- `e2e/probe-summary.mjs` checks all of this against the real WhatsApp without opening unread chats.

### From the check against the real WhatsApp (2026-12-20)

- The Unread chip carries the number of unread chats ("Unread35"); chips show their state with aria-pressed.
- Message ids no longer hold phone numbers, so wa.me links come only from chats named by their number
  (people not in his contacts).
- His own chat may not be in the chat list at all (archived): it is always opened from New chat ›
  Message yourself, whose top bar says "Message yourself"; the summary is sent only when the open
  chat's top bar says that (or ends in "(You)"). An own chat not in the list isn't marked unread
  afterwards. The check for another PC's summary then looks at the newest message in his own chat.
- A chat marked unread shows the label "Unread" in its row (seen by marking a read chat unread and back).
- Mentions of him show as "@<his first name>…", which the [for you] tag already looks for.
- 1.2.1: a chat opens only when the press lands on its name (a synthetic press on the row's cell does
  nothing on the real WhatsApp, so 1.2.0 stopped with "Couldn't open <chat>"). His own chat's top bar has
  three lines — his name, "… (You)", "Message yourself" — so it is recognised by any of them.
- 1.2.2 (Kenny, 21 December 2026: "If there is an error it should anyway continue to the end. Maybe
  order it by starting with individuals and ending with groups."): a chat that can't be opened, or
  read but not marked unread again, is skipped and named at the end of the summary ("Couldn't read
  (open it to check): …", "Read but couldn't mark unread again: …"), and the run carries on; this
  replaces "stop at once". Safety stop (implementer's call): after three chats in a row that stay
  read, it stops opening chats and sends what it has. People are read first, then groups, guessed
  from the chat list (an unread group's row shows its sender before the preview). The right-click
  that marks a chat unread goes to the chat's name (on the row it did nothing on the real WhatsApp).
- 1.2.3 (Kenny, 21 December 2026, after the first summary that arrived): each summary line starts
  with a left-to-right mark (and each name in the "still unread" lists ends with one), so a line that
  starts with a Hebrew name keeps its order; a blank line between groups. For people only, the 2
  messages before the unread ones go to the AI marked [earlier], as context: "Focus is the unread
  message though." Communities: a community's row opens its group, whose top bar names the group
  first and the community second, so a chat counts as open by either of the top bar's first two
  lines (probe16 on the real WhatsApp). Phone numbers are kept per chat once looked up
  (summary.phones), so each person costs the extra lookup only once; groups get no link (Kenny:
  "Groups we will have to skip for now"). WhatsApp's own unread position can't be put back: marking a
  chat unread brings back only the dot; the app's bookmark is what remembers where it got to.
  The number is read from ⋮ › Contact info (probe17: pressing the name or picture doesn't open it on
  the real WhatsApp; the number is a selectable "+…" line outside the chat; Escape closes the panel).
