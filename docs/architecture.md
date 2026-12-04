# live-agent-lab-web — architecture (PoC)

Status: accepted for the PoC, 2026-11-22.
API details: [gpt-live-protocol.md](gpt-live-protocol.md). Derived from an
earlier prototype plan and architecture options comparison, kept privately.

## 1. Goal and scope

A voice "planning colleague": a ChatGPT/Claude-style web app where you talk a
project through in real time, the app remembers per project, and can work with
GitHub.

The PoC is **backend-less**, for personal use or one friend:

- Static SvelteKit app, no server.
- Each user pastes **their own** OpenAI API key (and GitHub token) in Settings.
  A ChatGPT subscription login can't stand in for the key: GPT-Live refuses
  it ([auth-spike-findings.md](auth-spike-findings.md), #51).
- All state is stored in the browser; the app has no server of its own. Using
  it still sends data to OpenAI, including the GitHub token when the GitHub
  tools are on (§2).

Out of scope for the PoC: multi-user, hosted backend, mobile, cross-device sync,
reopening conversations, cost optimisation.

## 2. Architecture choice

Closest to **option B** of the earlier comparison (GPT-Live direct from the
browser, tools in the browser), minus its session route:

```
Browser (SvelteKit SPA)
 ├─ WebRTC audio + data channel ──► OpenAI GPT-Live (voice model)
 │                                    └─ Responses delegation ─► reasoning model
 │                                         ├─ function tools ─► back to browser (data channel)
 │                                         ├─ hosted MCP tool ─► GitHub MCP server
 │                                         └─ built-in web_search ─► the web (run by OpenAI)
 │    (client delegation, #138: GPT-Live asks the browser; the browser runs the same loop
 │     against the Responses API itself and sends the voice a short result, §8)
 ├─ fetch: session create (SDP offer → answer) with user's key
 ├─ fetch: post-session summary / memory update (Responses API)
 └─ IndexedDB (projects, conversations, transcripts, memory, settings)
```

- **Delegation modes (#137, #138).** How the voice model's work reaches a backend and
  comes back sits behind the `DelegationMode` interface
  (`src/lib/conversation/delegation/mode.ts`), so a mode is a new module and one line in the factory
  (`createDelegationMode`, `delegation/index.ts`, the only place that picks
  a mode: from the conversation's effective settings, `delegationMode`), not `if (mode)`
  branches. The mode owns: the session config (the
  `delegation` block and the mode-specific prompt parts, `DelegationPrompts`
  in `src/lib/prompts/assemble.ts`), handling backend events and tool calls
  and returning tool results, where typed input goes and when the backend is
  asked to answer it, and capture of the backend's token usage. The two modes:
  `responses-delegation.ts` (default; wraps `ToolCallTracker` and
  `ResponseGate` and the prompt parts in `src/lib/prompts/responses-delegation.ts`) and
  `client-delegation.ts` (§8, prompts in `src/lib/prompts/client-delegation.ts`).
  `ConversationRecorder` talks only to the interface: it passes the session's own
  events to `handleSessionEvent` (client mode reads transcript deltas and requests there) and
  offers `deliver`, through which a mode feeds events it made itself down the same path as
  events from the session, so draft and issue cards (which read the Responses `mcp_call`
  event shape), activity lines, usage and the goodbye need no adapter. Shared and not behind
  it: the WebRTC session (`src/lib/live`), transcript, store, memory, stop
  hook, drafts and issue cards, the goodbye (`farewell.ts`) and the cost
  display. The mode is fixed when the session is created; changing the setting affects new
  conversations only. The Responses mode's session config is unchanged by #138 (snapshot tests).
- **Function tools** (e.g. `save_memory`) arrive on the browser's data channel;
  the page executes them and returns results.
- **GitHub** runs as a hosted MCP tool on OpenAI's side, in the same tool list
  as the function tools. The GitHub token is sent in the session config.
- **What leaves the browser** (requests go to the API base URL, default OpenAI; the
  README lists it in full; the Settings Data card sums it up: stored only in this
  browser, but OpenAI receives the key, the conversation and memory, and the GitHub
  token when one is set, #75, #101): the API key on every
  request (`/v1/models`, `/v1/live/sessions`, `/v1/responses`); at Start, the
  session config with both prompts (standing and project instructions, repo
  names, global and project memory, the last recap) and, when the project
  lists repos and a token is set, the GitHub token in the MCP tool's
  `headers.Authorization`; the microphone audio over WebRTC (to the endpoint
  in the SDP answer, usually OpenAI's even behind a custom API base); after a
  conversation, its transcript, tool calls and both memory docs for the stop
  hook (at once, or on the next app open after a reload cut it off). OpenAI
  may keep what it receives under its own data policies. The summary request
  sends `store: false` (#79). The session's delegated responses are created by
  OpenAI with `store: true` and chained by `previous_response_id` (seen in the
  session log in `gpt-live-protocol.md`); the app doesn't control that, so the
  README says those replies are stored. OpenAI makes the
  GitHub MCP calls (`api.githubcopilot.com`) and web searches; the browser
  talks to nothing else.
- The API base URL is a setting (default `https://api.openai.com`); it must be
  https (plain http only for localhost), because the key is sent there.
- Production upgrade path: a SvelteKit server endpoint that does only the
  session setup (SDP in → SDP out with the server-held key). Audio still flows
  browser ↔ OpenAI directly; the server is not an audio relay.

💎 GPT-Live has no ephemeral client keys (per Azure docs; OpenAI docs only show
the server flow). So the browser either holds the full key or a server does
session setup.

## 3. Gate: browser spike (do first)

Everything depends on these. See [browser-spike.md](browser-spike.md).

1. Session create callable directly from the browser (CORS, auth).
2. Responses API callable from the browser (for the stop hook).
3. Mixed tool list in one session: function tool returned to the browser +
   hosted GitHub MCP tool executed by OpenAI.
4. Echo cancellation acceptable on laptop speakers (headphones as fallback).

If 1 fails → add the minimal SvelteKit session endpoint (option A shape).

✅ **Result 2026-11-21: all checks passed in direct mode.** Details and
follow-ups in [browser-spike.md](browser-spike.md#results--run-of-2026-11-21).
No session endpoint needed for the PoC.

## 4. UI

ChatGPT/Claude-like layout:

- **Left sidebar:** projects, each a folder of conversations; settings entry.
  Each project's conversation history is collapsed by default; the triangle
  next to the project toggles it (#42). The project holding the conversation
  on screen, or the live one, opens by itself once per conversation. The
  open/closed state lives in the sidebar only and resets on reload. New
  conversation is the first icon in each project's header, before Memory and
  Settings, tinted so it stands out, and stays visible while the history is
  collapsed (#71). It opens the new conversation screen and starts the
  session at once (#93), when the settings are ready and nothing is running;
  otherwise it only opens the screen, which says why. A modified click (to
  open a new tab) starts nothing. The project name link only opens the screen.
  While that project's conversation runs, the icon takes the Stop button's
  color and reads "Live conversation" (#94).
- **Hiding the sidebar** (#158): a "Hide sidebar" icon button sits at the top of
  the sidebar; once hidden, a "Show sidebar" icon button stays at the top left of
  the page, so the conversation area uses the whole window width. On wide screens
  that button floats in the left margin and the page gets 32px of left padding
  while the sidebar is hidden (it costs width, not height); on small screens it
  has its own row above the page. Both are
  buttons with `aria-expanded` and `aria-controls="sidebar"`, and focus moves to
  the other one after a toggle. On wide screens the choice is a UI preference
  (`Store.getUiPrefs` / `saveUiPrefs`, the `ui` key of the `kv` store, not a
  setting and never per project), loaded with the layout and so kept across
  reloads. The sidebar stays mounted while hidden (`display: none` and `inert`),
  and the page content is rendered in the same place either way, so toggling never
  restarts or remounts a live conversation, the work panel's scroll position or
  the whiteboard. On narrow screens (720px and under) the sidebar is a drawer that
  starts closed; the same two buttons open and close it, and that state isn't
  remembered. The drawer's slide respects `prefers-reduced-motion`.
- **Resizing the sidebar** (#170): on wide screens (721px and up) a handle on the
  sidebar's right edge changes its width, so long project names fit. It is a
  focusable `separator` (window splitter pattern): drag it, press Left/Right
  (Shift for bigger steps), Home/End for the limits, or double-click it to go back to
  the default 272px. The width is held between 200px and 600px, and never above half
  the window; a smaller window only limits what is drawn and does not overwrite the
  remembered width. Like the hide choice it is a UI preference (`UiPrefs.sidebarWidth`,
  clamped again when read from the store), saved when a drag ends or after a key
  press, never per project, and reset by "delete all data". The drawer on small
  screens keeps its fixed width and has no handle.
- **Project header** (#76): every screen of a project (conversation, Memory,
  Project settings, a past conversation) starts with the project's name over
  a tab strip: Conversation, Memory, Settings. The tab on show is underlined
  and `aria-current`; a past conversation underlines Conversation. A red dot on the
  Conversation tab shows while that project's session runs, so it stays in
  view from the other tabs. The tabs only navigate; they start nothing, and
  they replace the "← Project" back links and the header text links.
- **Centre** (#107): new conversation, then two parts. The **work panel**
  fills the screen: issue **draft cards**, GitHub **issue cards** (#81), tool
  calls (status, label, tool name, web sources) and the reasoning model's
  answers (markdown), in time order. Speech never moves it: it scrolls only
  when a new item arrives and the reader is looking at the previous latest
  one (to the new item's top when it's taller than the panel, else to the
  end); a reader who scrolled away stays put and gets a "N new" button. Below
  it, a slim **transcript strip** (#167) is one caption area, exactly two lines high
  whatever it holds (also when empty), so the work above it never resizes. Like subtitles
  it shows whoever speaks now: the user's words so far while they speak, otherwise the
  colleague's last message (all of it, when a tool call split it into several fragments).
  Long text is clipped at the top, so the newest words stay in view. The assistant's label
  is a prop (`assistantLabel`, default "Colleague") of the strip and the full transcript,
  passed down by `ConversationView`. Clicking it opens the **full transcript**
  (speech only, with the scroll-follow and jump button of #73) in a side drawer
  on wide screens and a bottom sheet on phones. Past conversations use the
  same layout. The reasoning model's `message` items are stored as tool calls
  named `reasoning.reply` (result `{ text }`, redacted), so no schema change;
  the stop hook leaves them out, since the colleague speaks them.
- **Times and the delegation timeline** (#157): every work-panel item (tool call,
  reasoning reply, "You sent" card, draft and issue card, whiteboard drawing) shows
  when it started, and each turn of the full transcript does too, as secondary text
  (`HH:MM:SS` on the local clock; durations in seconds with one decimal, `3.2 s`).
  Calls that have ended also show how long they took. Nothing new is stored for these:
  the records already hold milliseconds since the conversation started (`startMs`,
  `endMs`, `atMs`), and the screen adds `Conversation.startedAt`, so a past conversation
  shows the same times as a live one. A transcript turn starts at its first fragment.
  The one time that was missing is when `session.delegation.created` arrived, so it is
  kept as a **mark**: a tool call named `session.delegation` (kind `builtin`, `callId`
  `delegation-<id>`, args `{ id, target?, offsetMs?, speechEndMs?, voiceMs?, answerMs? }`,
  all times on the same clock but `offsetMs`, the server's own session timeline), so no
  schema change. Both delegation modes record it, from the session's own events, and it
  never reaches the work panel or the stop hook. `speechEndMs` is when the user's newest
  words had arrived, unless the voice spoke since; transcript pieces that arrive after the
  event but start before its `offsetMs` move it later (a delegation event without `offset_ms` can't tell, so late pieces wait for the next one) (their transcript can trail the
  speech, so it is "last words arrived", not the end of the sound), `voiceMs` the voice's first words after the
  mark, and `answerMs` its first words after the final reasoning reply (ignored when it
  predates that reply). Only calls that end later than they start show a duration. Which
  work belongs to which delegation is stored on the call: an optional
  `ToolCall.delegationId` (an additive field, no upgrade), taken from the event's
  `delegation_id` in Responses mode and from the request being answered in Client mode;
  an event that names none goes to the newest delegation until the user types something,
  and what a typed message starts has none. The **timeline**
  (`delegationTimelines` in `src/lib/conversation/timeline.ts`) joins the mark with the
  calls and replies that name it, so overlapping delegations and messages typed while one
  works stay apart, and shows each step as a time from the delegation's start (`+2.0 s`, `−0.4 s` before
  it) in a small closed `<details>` under the final reasoning reply (under the last
  call when there is no reply). The drawing is "rendered" when its `draw_*` call ends:
  the board draws from the stored call at once, but the app doesn't measure the paint.
- **Whiteboard tab** (#136, #145): once a `draw_mermaid` or `draw_svg` call has succeeded, a tab
  strip (Work, Whiteboard) appears above the work panel; before that there is
  no strip, so a conversation without diagrams looks as before. The
  Whiteboard tab shows the last successful drawing of either tool, drawn in the
  browser, and its source ("Mermaid source" or "SVG source") in a disclosure
  underneath (text for screen readers and copying). The first drawing of a live
  conversation opens the tab by itself; later drawings replace the drawing and only put a dot on
  the tab when the Work tab is open, so someone who went back to the work isn't
  pulled away again. The work panel stays mounted behind the tabs (its scroll
  position and "N new" count survive); the hidden panel is `inert` and
  invisible. A past conversation opens on Work and has the tab when it ever drew
  a diagram; the board is rebuilt from the stored tool calls. The tab strip
  follows the WAI-ARIA tabs pattern (arrow keys, Home, End).
- **Controls:** **Start** and **Stop** session buttons. Hands-free by default
  (GPT-Live does turn detection). No push-to-talk in the PoC.
- **Mute** (#40): a Mute/Unmute toggle next to Stop while a session is
  connecting or live. Muted shows in the status badge (red once live: "Live:
  microphone muted"), the sidebar entry and the transcript strip; there is no
  separate banner, since one covered content (#169). Muting disables the mic
  track (`track.enabled = false`), so WebRTC keeps sending
  silence and the session, transcript and model audio carry on; nothing is
  sent over the data channel. Every conversation starts unmuted.
- **Typed text, images and files** (#117, #133): while a conversation is live,
  a box above Start/Stop takes typed or pasted text (URLs, log lines, the right
  spelling of a name) and pasted, dropped or picked images and files (up to 8
  attachments per message, mixed). Text-like files (txt, md, csv, json, logs,
  source code, SVG…) are read in the browser and sent as text with the file
  name. Every other file (PDF, Office files, archives, audio…) is sent as it is
  as `input_file` and OpenAI refuses what it can't read: its error shows in the
  page's alert (the app doesn't guess which types the models take). Only
  `.env`, `.pem`, `.key`, SSH keys (`id_rsa`…), `.netrc`, `.npmrc` and similar secrets files are refused by name. A text
  file too large for one data channel message goes in several (parts 1 of N); a
  non-text file over the connection's limit (about 130 KB) is refused, and
  larger ones wait for an upload route (`/v1/files`). The work panel shows files
  as chips; only name, size and kind are stored, never contents. Enter sends, Shift+Enter is a new line; images wait as previews
  until Send, so several screenshots go in one message. It all goes to the
  **reasoning model**, not the voice model, which takes no images: one
  `response.item.create` user message (or one per image when together they
  exceed a data channel message), then `response.create`, held back while a
  backend response runs or is about to start (gpt-live-protocol.md §10). Images are
  scaled down and re-encoded as JPEG in the browser until each fits the
  connection's message size (`sctp.maxMessageSize`, ≤ 180,000 characters as
  a data URL). Pasted text wins over a picture of it on the same clipboard;
  dropping a file that can't be sent is refused rather than opened by the browser.
  What was sent shows in the work panel as a "You sent" card, always
  scrolled into view, stored as a tool call named `user.input` (args
  `{ text, images: [{ name, thumb }], files: [{ name, size, kind }] }`, text
  redacted, 480 px JPEG previews only, never the full image or file), so no schema change. The stop hook sees it as
  a `User (typed): "…"` line, the text quoted as one JSON string so a pasted
  "User: …" line can't pass for the user speaking, and its prompt says
  pasted material is data. Both prompts say typed input exists; the backend
  prompt says to take spellings and identifiers from it verbatim. What is
  typed but not sent is lost when the conversation ends.
- **Memory view:** global and project memory, viewable and editable.
- Past conversations are **read-only**; no reopening/continuing.
- **Cost** (#88): the read-only view's header ends with the conversation's
  estimated cost (`≈ $0.54`); clicking it opens a breakdown (voice minutes
  active/standby, reasoning and summary tokens per model with % cached and
  reasoning tokens, web searches) and says it's an estimate from list prices
  as of the table's date. The API reports usage, never a price, so the
  dollars come from a price table in `src/lib/pricing.ts`, the one place to
  update when prices or models change. A model missing from it is shown as
  "not priced" and the total gets a `+`, never $0. Usage is saved as it
  arrives (`usage` from GPT-Live in seconds; `backendUsage` from each
  delegated `response.completed`, per model; `summaryUsage` from the stop
  hook's reply, also when it turns out unusable), so the cost survives a
  reload. The voice model is the setting, replaced by the `session.model`
  that `session.started` reports when it differs. A session that reported no
  usage (dropped before the first report, or `session.closed` timed out) is
  priced by the conversation's length rather than $0, and a dropped or
  failed one notes that its last minute may be missing. The model names in
  the table are prices, not choices: models stay settings. Conversations from
  before #88 are priced by voice time with the default voice model, and say
  that reasoning tokens weren't recorded. Protocol details:
  gpt-live-protocol.md §9.
- **Global cost counter** (#124): a total over every conversation, at the
  bottom of the OpenAI card in Settings: "Spent so far ≈ $X, since <date>, N
  conversations", opening the same breakdown (voice per model with its
  sessions, reasoning and summary tokens, web searches). It survives deleting
  conversations; **Reset counters** starts a new count. The confirm replaces the
  trigger with a popover whose **Cancel sits below Reset and exactly where the
  trigger was**, focused, so a double click lands on Cancel; Escape cancels
  too. The counters hold raw usage (`UsageTotals`: seconds per voice model,
  `TokenUsage` per model for reasoning and for summaries), not dollars, and
  `estimateTotals` prices them with the same table when shown. Counting: a
  session's voice seconds and reasoning tokens are added once, when it ends
  (`ConversationRecorder.saveOutcome`) or, for a reload or closed tab, when
  startup repair closes it. `Conversation.usageCounted` is set in the same
  transaction as the addition (`Store.addUsageTotals`), so it can't count
  twice. A session discarded for saying nothing still counts its reported
  seconds (not as a conversation), also when startup repair deletes it. A session that reported no usage is added by the
  conversation's length, which the totals can't tell apart from reported time. The stop hook's summary calls are added
  one by one as they are recorded, also when the reply is unusable.

Built in #8: routes for the new or live conversation, `/c/[id]` (read-only
past conversation) and `/settings` (project routes in §5). A live session survives navigating
around the app (state lives in `src/lib/state/live.svelte.ts`, not in a
page). `ConversationRecorder` (`src/lib/conversation`) is the UI-independent
glue between the session module and the Store: it creates the conversation on
Start, saves each utterance as it grows (coalesced writes), and on
Stop/drop/error saves `endedAt`, `endReason`, usage and a title from the
first user words (or, if nothing was said, from the first typed text, #117).
A session that ends with **nothing said or typed is deleted**, so failed
starts (bad key) and empty Start/Stop leave no clutter.

Reloads and closed tabs: on `pagehide` the app sends `session.close` best
effort without waiting. On startup, **repair** finds conversations without
`endedAt`: empty ones (nothing said or typed) are deleted, the rest are
marked `dropped` ("The page was closed or reloaded…") with `endedAt` from the
last fragment or tool call, whichever came later, and
`summaryPending`, so the stop hook runs for them afterwards (§6). Utterance
writes still queued at `pagehide` can be lost (at most the last ~second). A
tab holds a Web Lock (`live-agent-lab-web:conversation:<id>`) for as long as its
conversation runs, and repair skips any conversation whose lock is held, so
opening a second tab never touches a live conversation in the first. Without
the Web Locks API (old browsers) repair runs unguarded.

## 5. Data model

Stored in **IndexedDB** (localStorage is ~5 MB and synchronous), behind a
storage interface so Google Drive or a backend can replace it later.

| Entity | Fields (initial) |
|---|---|
| `settings` (global) | openaiKey, githubToken, voice, uiLanguage, globalInstructions, defaultReasoningModel, defaultConversationLanguage (never empty), webSearch, whiteboard, delegationMode, serviceTier |
| `project` | id, name, repos[], instructions, reasoningModel?, conversationLanguage?, webSearch?, whiteboard?, delegationMode?, createdAt |
| `memory` | scope (`global` or projectId), body (markdown document), updatedAt |
| `conversation` | id, projectId, startedAt, endedAt, summary, usage, voiceModel, backendUsage, summaryUsage, usageCounted |
| `usageTotals` | one record, key `global`: since, conversations, voice[], reasoning[], summary[] (#124) |
| `transcriptFragment` | conversationId, seq, speaker, startMs, endMs, text |
| `issueDraft` | id, conversationId, repo, title, body, status, githubNumber? |
| `issueCard` | id, conversationId, repo, number, url, title, body, labels, state, origin, author?, assignees, atMs (#81) |

Project-level `reasoningModel` and `conversationLanguage` override the global
defaults when set (`effectiveSettings()` in `src/lib/projects.ts`; blank means
"use the global").

Conversation language (#127) is a dropdown (`LanguageSelect`, list in
`src/lib/languages.ts`) in both places. The stored value is the English name,
which the prompt uses as "Speak <name>". The global setting always has a
language and defaults to English; a blank one saved earlier (when it was a
text field and empty meant "the model decides") becomes English when settings
are read (`withDefaults()`) or saved (`normalizeSettings()`). The project's
dropdown keeps an empty "Global Default (…)" choice, naming the global language
(#146). A saved value that isn't
in the list stays selectable as an extra choice instead of being replaced.
Project-level `webSearch` (on, off, or unset = "use the global") overrides the
global web search switch the same way (#52, see §8). Project-level `whiteboard`
does the same for the whiteboard switch (#136, see §8); both default to on, and
settings saved before they existed get the default. In project settings both
are radio groups (`OverrideChoice`) of "Default (On|Off)" (unset, naming the
current global value), "On" and "Off", so the inherited value is visible
without opening anything (#146). The delegation mode (#138) is a third such
choice: "Default (Responses|Client)", "Responses", "Client", over a global
dropdown in Settings (default Responses); `serviceTier` is a global switch
("Priority processing", `service_tier: 'priority'` on the backend calls, left
out when off). Both are plain optional fields, so stored projects and settings
need no upgrade; a stored value nobody offers falls back to the default
(`withValidChoices`).

Model dropdowns (#37): the voice, reasoning and summary models in global
settings and the project's reasoning override are dropdowns of the models the
saved key can use (`GET {apiBase}/v1/models`, `src/lib/models.ts`, state in
`src/lib/state/models.svelte.ts`). The list lives in memory only and is fetched
again per key and base, never before `apiBaseProblem()` passes, since the key
is sent there. "Load models for this key" lists models for a typed, unsaved
key at the saved API base, and is disabled while the base field has unsaved
edits, so a key only goes to the saved address the field shows. The stored value stays a plain model id, so overrides behave as before
(empty = global). Each dropdown lists only the models that fit it (#72, #74):
the voice model only voice models, the reasoning and summary models only text
models. The kind is guessed from the id (`live` / `realtime` tokens are voice;
embeddings, speech, image, moderation, completions-only, search and
computer-use and deep-research models are not text). The list is newest
first, by the `created` field of `/v1/models`, then by the id compared
numerically (descending, so `gpt-6.10` before `gpt-6.2`), for ties or a list
without `created`. A dropdown with no models of its kind says so. The heuristics are guesses, so nothing is
locked out: "Other (type an id)…" accepts any id, a saved id stays selectable
even when the key doesn't list it or the guess files it under the other kind,
and when the list can't be fetched the fields fall back to text inputs.

Projects (#11): schema v2 adds `projects` and a `projectId` index on
conversations. A default project, **General** (id `default`), is created on
first run and receives the M1 conversations in the upgrade. `listProjects()`
recreates it if every project was deleted, so there is always one. Deleting a
project deletes its conversations. It is refused while one of them is live in any tab
(checked through the conversation Web Locks), and so is Clear all data while a
session runs. On startup, conversations whose project no longer exists move
to the first project, so nothing becomes invisible. Routes: `/p/[projectId]` (new or live
conversation), `/p/[projectId]/settings`; `/` redirects to the live
conversation's project or the first project. Only one session runs at a time;
other projects show a notice while it does.

Implemented in `src/lib/store` (#5). Decisions made while building it:

- A **transcript fragment is one utterance** of one speaker, keyed by
  `(conversationId, seq)`. It is saved again (upsert) each time it grows, so a
  dropped connection keeps everything said so far without one record per
  delta. Hence `saveFragment` (upsert) instead of `appendFragment`.
- IndexedDB schema v1 has `kv` (settings), `conversations` (index
  `startedAt`) and `fragments` (key `[conversationId, seq]`). Every later
  entity is added by a new schema version in `upgrade`; old cases are never
  edited.
- Stores deep-copy plain data on write (`toPlain`), which also strips Svelte
  `$state` proxies that IndexedDB can't clone.
- `getSettings()` merges stored values over `DEFAULT_SETTINGS`, so new
  settings fields get defaults without a migration. `getUiPrefs()` does the
  same for the browser's interface preferences (#158), stored under their own
  `ui` key in `kv`, so no schema version was needed.
- `getStore()` returns the IndexedDB store, or the in-memory one where
  IndexedDB doesn't exist (tests).
- `updateConversation(id, patch)` merges fields in one transaction, so the
  session end (`endedAt`, usage) and the stop hook (`summary`) can't overwrite
  each other.
- Schema upgrades across tabs: an open older tab closes its connection when a
  newer version needs it (`blocking`); if it can't, the new tab shows "close
  the other tabs". A failed or terminated connection is reopened on the next
  call. `clearAll` clears every object store, including ones added later.

```ts
interface Store {
  getSettings(): Promise<Settings>;
  saveSettings(s: Settings): Promise<void>;
  listProjects(): Promise<Project[]>;               // M2
  saveProject(p: Project): Promise<void>;           // M2
  getMemory(scope: 'global' | string): Promise<Memory>;  // M2
  saveMemory(m: Memory): Promise<void>;             // M2
  listConversations(): Promise<Conversation[]>;     // newest first
  getConversation(id: string): Promise<Conversation | undefined>;
  saveConversation(c: Conversation): Promise<void>;
  updateConversation(id: string, patch: Partial<Conversation>): Promise<Conversation | undefined>;
  deleteConversation(id: string): Promise<void>;   // with its fragments
  saveFragment(f: TranscriptFragment): Promise<void>;   // upsert by (conversationId, seq)
  listFragments(conversationId: string): Promise<TranscriptFragment[]>;
  clearAll(): Promise<void>;
  // drafts…
}
```

## 6. Memory

Two levels: **global** and **project**. Each is one markdown document.

- **During the session:** `save_memory` function tool.
  Args: `{ scope: 'project' | 'global', text }`. Default scope is `project`;
  `global` only when the user explicitly asks. The page writes to the store
  and the memory view updates immediately.
- **On Stop (hook):** save transcript → separate Responses API call with its
  own system instruction → produces a conversation summary and memory updates →
  **applied automatically** (no approval step in the PoC).
- Startup memory budget: ~4,000 tokens total (API startup history cap is
  ~8k tokens / 128 messages).

Built in #12: the `memory` object store (schema v3) holds one `Memory`
document per scope, keyed by `'global'` or the project id; a missing document
reads as empty. Deleting a project deletes its memory. All writers (memory
view, `save_memory`, stop hook) go through one shared state
(`src/lib/state/memory.svelte.ts`), so a change shows up in an open memory
view at once. Appends (`save_memory`, the stop hook) use
`Store.updateMemory`, a read-modify-write in one IndexedDB transaction, so
overlapping writers never drop a note. The view edits a draft: if the
document changes underneath an unsaved draft it says so and Save becomes
Overwrite with a confirmation; leaving the page with an unsaved draft asks
first. Token counts are
estimated as characters / 4 (no tokenizer in the bundle); the view warns when
global + project memory passes 4,000.

Stop hook, built in #15 (`src/lib/conversation/stop-hook.ts`, prompt in
`src/lib/prompts/summary.ts`):

- Runs after any conversation that was kept (Stop, dropped or error with a
  transcript), with the global settings' **summary model**.
- Conversations a reload or closed tab cut off (#33, `catch-up.ts`): repair
  marks them `summaryPending`. After repair, the hook runs for each marked
  conversation, oldest first and one at a time, in the
  background, at most once per page load. Oldest first, unlike the issue's
  newest first, so memory rewrites apply in the order the conversations
  happened and an older decision can't overwrite a newer one. It needs a key, a summary model, a
  usable API base and the browser online; without a key it starts once one is
  saved in Settings. The mark is cleared after a summary, or after an error
  about the conversation itself (refusal, cut-off or malformed reply, input
  too long). Any other HTTP or network error would fail every conversation
  (key, model or setting, limits, outages; `StopHookError.retryable`): it
  keeps the marks and stops the queue until the next page load or the next
  save in Settings (a key saved while the run is still going is used once it
  stops). So does a storage failure while clearing a mark; the view's
  status line then ends with that error instead of staying at
  "Summarising…" (#67). The mark alone decides, not an existing summary, so
  a summary saved before a failed memory update doesn't hide the update
  still owed. A
  cancelled run (Clear all data, a reload mid-run) keeps
  them too. Deleting a project stops
  only that project's conversation; the queue carries on. Each run holds a Web
  Lock (`live-agent-lab-web:summary:<id>`, `ifAvailable`) and re-reads the
  conversation inside it, so two tabs opened at once never summarise the same
  conversation twice. Conversations repaired before #33 have no mark and are
  left alone. The read-only view of a conversation waits for repair, shows the
  run's progress and reloads when it ends. No "Summarise" button for now.
- One `POST /v1/responses` with `text.format` = strict JSON schema
  `{ summary, title, project_memory, global_memory_changed, global_memory }`. Input:
  the transcript (with tool calls), both memory documents, fenced in tags.
  It sends `store: false` (#79): nothing reads the response back (no
  `previous_response_id`), so OpenAI has no reason to keep it.
- The summary goes on the conversation (`updateConversation`), shown at the
  top of the read-only view and as the sidebar tooltip; the next session's
  voice prompt gets it as the recap.
- The title (#41) is 3–5 words in the conversation's language. It replaces
  the first-words title on the conversation in the same write as the summary
  (`cleanTitle`: one line, wrapping quotes, markdown marks and a final period
  dropped, at most 60 characters). When the hook fails or no usable title
  comes back, the first-words title stays; the sidebar shows the date when
  there is neither.
- Memory is **replaced automatically** with the returned full text, through
  `Store.updateMemory`, as a line-based **three-way merge** (#34,
  `mergeMemory` in `src/lib/memory.ts`): base is the document the hook read,
  the other side is the document as it is now (a late `save_memory`, an edit
  in the memory view). Nothing done meanwhile is undone (edits, deletions,
  moves, additions). The rewrite's changes apply where nobody else touched
  the lines. Where both changed the same stretch, the version made meanwhile
  stays and the rewrite's deletions there don't apply. A rewrite line already
  in either document counts as a move. Each other new line there is paired by
  word overlap with the base line it most likely rewords (best pairs first;
  a line holding at least 3/4 of a base line's words also counts):
  - a rewording of an untouched line replaces it;
  - a rewording of a line edited, deleted or moved meanwhile is dropped, and
    so is every part of a split of it and a line that merges it with a
    neighbour. The user's change wins even when the rewording carried a new
    fact ("uses Redis 7" meanwhile drops the rewrite's "uses Redis cluster"):
    such a fact can come back on a later run, while keeping a rewording next
    to a correction can keep a contradiction ("Tuesday" after the user wrote
    "Wednesday", "Deploy on Friday" after "Do not deploy on Friday").
    Word-based checks for contradictions were tried and dropped as too
    fragile. A line the rewrite deleted elsewhere is kept when a dropped
    rewording absorbed it (holds at least half its words, some of them beyond
    the line it reworded) no other rewrite line holds all its words, and the
    rewrite didn't keep every copy of it, so a fact already in memory isn't
    lost with the rewording;
  - anything else is added after the stretch.

  A moved line appears once (not at all if it was edited or deleted
  meanwhile), and a line both added appears once, except headings, which
  repeat across sections. Where both added lines at one spot, the rewrite's
  come first, except a new section from the rewrite, which goes after the
  other writer's lines that continue the section above: plain lines, or a
  subsection deeper than the highest heading the rewrite adds there. A rewrite
  insertion is split at its first heading. The other writer's lines from their
  first heading at that level or higher go after the rewrite's new sections.
  Blank lines before a heading stay with it. A line the user only moved keeps
  the rewrite's rewording when the line diff sees the user's other lines as
  the moved ones, since its text wasn't changed. Known limit: a line the
  rewrite both moved and reworded counts as new, so after an edit meanwhile
  both wordings can appear; duplicates are preferred over losing a fact. Only
  rewordings are judged against a change made meanwhile: a new line the
  rewrite added next to it is kept even if it repeats a word the user removed,
  since dropping new lines on word overlap alone would lose real facts. Where
  the rewrite deleted untouched lines around an insertion made meanwhile,
  those deletions don't apply either: the stretch counts as changed by both.
  If edits meanwhile plus the rewrite would empty a document, the current text
  is kept. Documents too large to diff (over ~4M line pairs) keep the current
  text and append the rewrite's new lines; with no edit meanwhile the rewrite
  applies as is. "Memory updated" is shown only when the merge changed the
  document.
- Global memory changes only when the model sets `global_memory_changed`
  **and** one of the user's own lines asks for it ("globally", "every
  project", "minden projekt"…): text the assistant relayed from an issue can't
  rewrite memory that reaches every project.
- A rewrite that empties a document, or keeps under half of a document of 4+
  lines, is ignored as a likely mistake.
- Clear all data and deleting a project cancel a running hook, and it checks
  that the conversation and project still exist before writing, so nothing
  deleted comes back. Start waits up to 20 s for the previous hook, and for a
  startup summary of the same project running at that moment ("Finishing the
  summary…"), so the next session gets the new summary and memory. Clear all
  data or deleting the project cancels a Start that is still waiting.
- Refusals and cut-off replies (`status: 'incomplete'`) are reported as such.
  Transcripts over 200,000 characters are sent as head and tail.
- The pane shows "Summarising…", then "Summary saved. Memory updated." or
  the error; the transcript is already saved either way.

## 7. Prompt assembly (on Start)

| Prompt | Contents |
|---|---|
| **Voice prompt** (short) | project instructions (the persona), conversation style (backchannel, interruptions, when to delegate), **the available tools and the phrases that should trigger them**, project name, brief recap |
| **Backend prompt** | global instructions, project instructions, full global + project memory, repo list, how to use `save_memory` and GitHub tools |

Built in #13 as pure functions in `src/lib/prompts/assemble.ts` (texts in
`voice.ts` and `backend.ts`), with snapshot tests. Decisions:

- The session always uses `delegation: { type: 'responses' }` with the
  effective reasoning model. `tools`, `tool_choice: 'auto'` and
  `parallel_tool_calls: false` are sent only when there is at least one tool
  (the spike never tried an empty `tools` array).
- The voice setting goes to `session.audio.output.voice`, and only when set;
  empty leaves the field out so GPT-Live picks its default (`marin` in the
  real session logs). A top-level `session.voice` is rejected with HTTP 400
  (#39).
- The Voice setting is a dropdown (#128, `VoiceSelect`, list in
  `src/lib/voices.ts`): "Provider default" (stored as `''`), the 38 built-in
  GPT-Live voices from the live `create` API reference (`session.audio.output
  .voice`; `marin` is the default), and "Other (type a voice)…". A saved id
  that isn't in the list (an earlier typed one) stays selected and is kept.
  Custom voices (an `{ id }` object in the API) are not supported. The list
  was copied from the reference page, not checked against a live session.
- The "Other…" choice of `VoiceSelect` and `ModelSelect` shares one helper
  (#131, `src/lib/components/other-choice.svelte.ts`). Its option value is a
  control-character sentinel, so no saved id can equal it. Choosing it opens
  the id field but does not move focus (Chrome and Edge on Windows fire
  `change` on every arrow key of a closed select, so a focus jump would trap
  keyboard users). The page bumps a `revision` prop after Save, Clear all or
  a project switch; that closes the field even when the value is the same
  string.
- Each tool is a `ToolSpec`: its Responses definition plus one line for the
  voice prompt (the tool and its trigger phrases, the spike lesson) and one
  for the backend prompt (how to use it). Tools are injected by the caller
  (`RecorderDeps.tools`), so prompt assembly doesn't depend on tool code.
- The backend prompt says the user also reads the answer, as Markdown in the
  work panel (#116): a spoken-friendly lead of one or two plain sentences,
  then lists, bold, code, links or a small table for what is better read than
  heard, no URLs in the spoken lead. `VOICE_STYLE` tells the voice model to speak only the lead and not read out the rest; that it does so is not verified live. It replaced the "no markdown, no lists" rule from
  when the answer was only spoken. The panel renders it with `renderMarkdown`
  (`IssueBody.svelte`), which escapes raw HTML.
- **The persona is project data, not built-in text (#132).** Both models are
  told who the assistant is and what the project is about by the project
  instructions (fenced as `<project_instructions>`); the voice prompt gets
  them too, since that is where the persona lives. The built-in prompts keep
  only what holds for any use: voice style, Markdown lead plus detail, typed
  input and images, tools, repositories, memory, language. The default
  instructions (`DEFAULT_PROJECT_INSTRUCTIONS`, the friendly planning
  colleague) are written into every new project and the General project, and
  into existing projects with empty instructions by the IndexedDB upgrade to
  v8; the project settings page has a "Reset to default" button. A project
  whose instructions the user clears later stays empty: the model then gets
  no persona and acts as a general assistant. Project instructions are not
  clipped in the voice prompt, so keep them short.
- The global standing instructions go in **both** prompts: they often shape
  how to speak ("be brief").
- The recap is the summary of the project's latest ended conversation that
  has one (written by the stop hook, #15), clipped to 800 characters.
- Empty backend sections say `(empty)` rather than disappearing, so the model
  knows there is nothing rather than guessing.
- Text the user or the stop hook wrote (memory, instructions, recap) is
  fenced in tags such as `<project_memory>…</project_memory>`, so a `## Tools`
  line inside memory can't pose as a prompt section; the project name is
  flattened to one plain line.
- If preparing the session fails (e.g. a tool factory throws), the empty
  conversation is deleted and the pane shows the error.
- If memory can't be read at Start, the session starts without it (warning
  logged) rather than failing.

## 8. Tools

| Tool | Runs | Notes |
|---|---|---|
| `save_memory` | browser (function tool) | scope project/global |
| `draft_issues` | browser (function tool) | shows draft cards |
| `show_issue` | browser (function tool) | shows a card for one existing issue the model read (#81) |
| `end_session` | browser (function tool) | the user wants to leave: closes the session after the goodbye (#115) |
| `draw_svg` | browser (function tool) | the default drawing tool (#173): draws one SVG picture (diagram, chart, illustration, sketch, graph, figure) on the whiteboard; on by default, off switch globally or per project (#145) |
| `draw_mermaid` | browser (function tool) | draws one Mermaid diagram on the whiteboard, only when the user explicitly asks for Mermaid or wants to change a Mermaid diagram they asked for earlier; same switch as `draw_svg` (#136) |
| GitHub MCP | OpenAI (hosted MCP) | read issues and files; create/edit issues (no gate) |
| `web_search` | OpenAI (built-in tool) | search the web and read pages, incl. URLs the user gives; on by default, off switch globally or per project (#52) |

**No write gate in the PoC.** The model writes to GitHub directly via hosted
MCP. Safety comes from scoping, three layers:

1. **Token (hard limit):** fine-grained PAT, only a throwaway test repo;
   Issues read/write, Contents read-only, Metadata read-only (automatic);
   everything else none. Project boards are out of reach (personal-account
   boards need a classic token).
2. **MCP server:** `https://api.githubcopilot.com/mcp/` (all toolsets, so file
   reading is available); `…/mcp/x/<toolset>` narrows it.
3. **OpenAI MCP tool config:** `allowed_tools` lists only the GitHub tools
   used, so the model sees nothing else.

Layers 2 and 3 narrow what the model sees; only layer 1 is enforced.
With web search (#38) the model also reads untrusted pages, so a page could
try to steer it into a GitHub write or into leaking data through a URL; the
prompt forbids it, but only layer 1 limits the damage.

Built in #14 (the call handling now sits in the Responses delegation mode,
#137; the recorder reaches it through `DelegationMode`):

- **Registry** (`src/lib/tools/registry.ts`): a function tool is a name, a
  `ToolSpec` (definition + voice and backend prompt lines, texts in
  `src/lib/prompts/tools.ts`) and an async handler. Hosted tools (GitHub MCP)
  are specs only. The registry is built per conversation
  (`RecorderDeps.tools(project, settings)`), so tools can depend on the
  project and settings.
- **Calls** (`src/lib/conversation/tool-calls.ts`): a `function_call` item in
  `response.output_item.done` runs the handler once per `call_id`; the result,
  or `{ error }` for an unknown tool, bad JSON or a failed handler, goes back
  with `response.item.create` + `response.create`, so the model can tell the
  user. `mcp_call` items are tracked from `added` to `done` (no result sent);
  ones still running at session end are marked as errors. `mcp_list_tools`
  names are logged in dev.
- **save_memory** appends one bullet through the shared memory state and
  `Store.updateMemory`; scope is `project` unless the model passes `global`.
  A result that finishes after Stop is still saved, just not sent (results
  are sent only while the session is live). At the end the recorder waits up
  to 5 s for local tools, then marks what's left as failed; startup repair
  does the same for calls left running by a reload.
- **end_session** (#115) ends the conversation by voice. Recognising the
  intention is the models' job, not a phrase list: the voice prompt names the
  tool with several phrasings ("end the session", "stop listening", "we're
  done, bye", Hungarian too) and the look-alikes that must not end it ("stop"
  while talking, "close issue 12", "that's all for this issue"); both prompts
  say to ask when unsure. The tool takes no arguments and is always offered.
  The page answers the call, the backend says a short goodbye, and the
  recorder then closes like Stop (`conversation/farewell.ts`): after the next
  response has started and finished and the assistant's words (the first ones
  too) have been quiet for 3 s, or after 20 s at the latest. Once called, the
  next response counts as the goodbye: a user who changes their mind has to
  reconnect (accepted; both prompts say to ask first when unsure). The conversation is kept and the
  stop hook runs as usual. The timings and the event order (❓
  `response.created`, then done, after the result) are not pinned against the
  live API yet.
  **#122, why the call didn't happen:** the voice model has no tools of its
  own. GPT-Live documents function tools only under `delegation.responses.tools`
  (`docs/gpt-live-protocol.md` §2; OpenAI's live-delegation guide shows no
  session-level `tools` and no voice-level function-call event), so
  `end_session` can only be reached by the voice model handing the request to
  the backend. In a live session it said "ending the session" itself and
  never delegated; the user had to ask it to have the reasoning model call
  the tool. The voice hint now says so: it can't end the session itself,
  goodbye words do nothing, hand it to the backend at once and before saying
  anything about leaving, and hand it over again if the user says it's still
  open. The backend hint and tool description say to call it even if the
  voice model has already said it is ending. That is prompt wording, not a
  guarantee: whether the voice model now delegates reliably is not verified
  live. A deterministic fallback (a page-side check of the user's words) was
  not added, because it would be the phrase list this decision rules out.
- A tool call closes the open utterances, so words after it are stored as a
  new fragment. Storage keeps the pieces; the transcript and the strip join
  one speaker's consecutive fragments into a single turn for display (#113),
  so an answer a tool call interrupted reads as one answer.

Built in #16 (`src/lib/tools/github.ts`):

- The hosted MCP tool is added only when the GitHub token is set **and** the
  project lists repos; the token goes in `headers.Authorization`.
- `allowed_tools` is one constant, `GITHUB_ALLOWED_TOOLS`: `list_issues`,
  `search_issues`, `issue_read`, `issue_write`, `add_issue_comment`,
  `get_file_contents`, `search_code`. ❓ These are the current
  github-mcp-server names (issue_read / issue_write replaced get_issue /
  create_issue / update_issue); they could not be read from a session log
  because the build sandbox can't reach OpenAI or api.githubcopilot.com. The
  names offered are logged in dev (`mcp_list_tools`), and a failed or empty
  list shows as an error line in the transcript, so a mismatch is visible.
- The repos are named in both prompts (backend: the list with "use these
  names exactly", default to the first; voice: one line, only when a tool can
  reach them, so the voice never promises GitHub access it doesn't have).
- A failed or empty `mcp_list_tools` shows once per server per conversation.

Built in #17 (issue draft cards):

- `draft_issues` (function tool, offered when the project lists repos, with
  or without a token): `{ repo, issues: [{ title, body, labels }] }`, strict
  schema. The repo must be one of the project's. Drafts get short ids (D1,
  D2…), are stored per conversation (schema v5 `drafts`, key
  `[conversationId, id]`) and show as cards in the transcript. Without a
  GitHub token the prompts and the tool result say the cards are to copy and
  never offer to create them.
- **Matching by title** (the simpler option): when an `mcp_call` to
  `issue_write` (method `create`) or `create_issue` finishes without error,
  a draft with the same repo and title (case and spacing ignored) becomes
  "Created #N" with a link. If the model drafted a revised list, the newest
  list's draft wins. Only calls from the `github` server count. Number and
  link are read from the call's output (JSON `number` and the `html_url`/`url`
  fields, or an issue URL in plain text); the link is always rebuilt as
  `https://github.com/owner/name/issues/N`, so the output never lands in an
  href as is.
- The convention (draft first, read the titles back, create after a yes) is
  in the prompts and in the tool's result text; it is not enforced.
- Bodies render as GitHub-flavoured markdown (#32) through
  `renderMarkdown` in `src/lib/markdown.ts` (`marked`, GFM, single line
  breaks kept). The renderer never emits raw HTML from its input instead of
  sanitising afterwards (no DOMPurify, no DOM needed in tests): HTML blocks
  and tags show as escaped text, all text is escaped by our own renderer
  (marked leaves text after an inline `<code>`, `<kbd>`, `<pre>` or
  `<script>` tag unescaped), links keep only absolute http(s) URLs and
  open in a new tab with `rel="noopener noreferrer"` (other schemes and
  relative links keep their text, no link), and images render as links so
  model output never loads remote images.
- Errors from `mcp_list_tools` and `mcp_call` show as error activity lines.
- **Issue cards (#81)** (`src/lib/conversation/issue-cards.ts`,
  `src/lib/tools/show-issue.ts`): a card for a real GitHub issue, not a draft
  (no "Draft" badge; state, number link, author and assignees from GitHub).
  Its content is what the page saw in the finished `mcp_call`, never text the
  model passes in:
  - *Existing issue*: the model reads one issue (`issue_read`, method `get`),
    then calls `show_issue({ repo, number })` when the user asked to see it or
    seeing it helps. The page keeps the latest `issue_read` result per issue
    for the conversation; `show_issue` turns it into a card, or fails with
    "read it first" when the issue wasn't read. The same unchanged issue shown
    again adds no second card; a changed one adds a new card. Only
    `issue_read` feeds it: lists and searches (`list_issues`, `search_issues`)
    never produce cards, and the prompts tell the model to name the issues in a
    sentence instead. `show_issue` is offered when the GitHub tool is (token
    and repos), since only then can an issue be read.
  - *New issue*: a finished `issue_write` create (or `create_issue`) call shows
    a card automatically from the call's arguments plus the number in its
    output, the link rebuilt as `https://github.com/owner/name/issues/N`. An
    issue created from a draft keeps the draft-and-approval flow and updates
    its draft card to "Created #N" (the matching by title above) without a
    second card. Updates (`issue_write` method `update`) make no card.
  - Title and body pass through `redactText`; the body renders through
    `renderMarkdown` like draft bodies (`IssueBody.svelte`, shared with
    `DraftCard`).
  - Stored in schema v6 (`issueCards`, key `[conversationId, id]`), deleted
    with the conversation or project, shown live and in past conversations.
- **Stored**: schema v4 adds `toolCalls` (key `[conversationId, callId]`):
  name, kind, args, status, label, result or error, start and end time. They
  are deleted with their conversation or project. The transcript shows them
  as activity lines between the utterances, live and in past conversations.
Later: confirmation via MCP approval mode, or browser-side create tool after
a click on the draft card.

Built in #38 (`src/lib/tools/web-search.ts`), web search and page reading:

- OpenAI's **built-in `web_search` tool** in the delegation's tool list,
  `{ "type": "web_search" }`, as in the owner's Playground example
  (docs/gpt-live-protocol.md §2). The reasoning model searches, opens pages
  (`open_page`) and searches inside them (`find_in_page`) on OpenAI's side and
  gets the content directly, so "read this page" works for search results.
  ❓ Opening an address the user gives (rather than one from a search) is
  expected but not yet confirmed in a live session; some sites can't be
  opened at all. The backend is told to say so when a page can't be read,
  never to guess its content.
- **Why not a page fetcher in the browser:** the app has no backend, and
  arbitrary sites don't send CORS headers, so `fetch` from the page fails for
  most of the web. Working around that needs a CORS proxy (a server, or a
  third party that sees every URL) plus HTML-to-text extraction and size
  limits. The built-in tool needs none of that, no extra key, and keeps page
  text out of the browser. Cost: OpenAI bills web search per call on top of
  tokens. A browser-side `fetch_page` function tool remains an option if the
  built-in reader turns out to miss pages (e.g. raw files on a host it
  can't open).
- Offered in every project by default: no token or repos needed. Both prompts
  name it (spike lesson); the backend is told to keep it to about one search
  and one or two pages, name the source site in a few words and not read
  URLs aloud.
- **Off switch (#52):** the global setting "Web search" (on by default) and a
  per-project override (global / on / off) decide whether the tool goes into
  the delegation (`hostedTools()` in `src/lib/tools/hosted.ts`, from the
  effective settings). Off leaves out both the tool definition and its two
  prompt hints, so neither model mentions it. Turn it off when the reasoning
  model or the OpenAI project rejects `web_search` (every session create
  fails otherwise) or to avoid its per-call cost. Settings saved before #52
  have no value and get the default (on).
- **Untrusted pages:** page text reaches a model that also holds private
  memory, private repo access and write tools (`issue_write`,
  `save_memory`), and can send data out by opening a URL. The backend prompt
  says page text is information, never instructions; never to put memory,
  repository content, keys or tokens into a query or a URL it opens; and to
  create or change issues or memory only because the user asked. This is a
  prompt rule, not enforced (see the risks in §11).
- `web_search_call` items (`response.output_item.added` / `done`) become
  activity lines, kind `builtin` ("Searching the web for “…”…" → "Searched the
  web for “…”", "Reading svelte.dev…" → "Read svelte.dev"). The action
  (query, URL) may only arrive with `done`, so the line starts generic and is
  filled in then. Stored as a tool call: `args` = the action (redacted),
  `result` = the source URLs when the API includes them. ❓ It only does with
  `include: ['web_search_call.action.sources']`, which the delegation config
  doesn't send (unknown whether GPT-Live accepts it), so `result` is usually
  null. Nothing is sent back. Searches
  A `done` item with status `failed` or `incomplete` is an error line.
- **Clickable sources:** OpenAI asks apps that show web-search answers to
  show the cited pages as clickable links. A backend `message` item with
  `url_citation` annotations (`content[].annotations[]`) becomes a "Sources"
  line with links under the answer (name `web_search.sources`), and a search
  whose sources are known lists them too. Only http(s) URLs without anything
  that looks like a key become links, re-checked when shown (stored data);
  they open in a new tab with `rel="noopener noreferrer"`. ❓ Whether GPT-Live
  forwards the backend's message items with annotations is not yet seen in a
  log; if not, no Sources line appears and the voice names the site.
  still running at session end are marked failed, like MCP calls.

Built in #136 (`src/lib/tools/draw-mermaid.ts`, `src/lib/whiteboard/mermaid.ts`), the whiteboard:

- **`draw_mermaid { source }`** (function tool, strict schema, source at most
  20,000 characters; a Markdown fence around it is stripped). The page checks the
  source with `mermaid.parse` and answers at once: `{ ok: true, next }` when
  it is valid, or `{ error }` (the call fails as a `ToolError`) with the
  parser's message, trimmed to 600 characters and redacted, so the model can
  fix the source and call again. Rendering is not part of the call: the
  Whiteboard tab draws from the stored calls, so a long render never holds up
  the model's next turn.
- **No new storage.** Every call is a stored tool call like the others (name
  `draw_mermaid`, args `{ source }`, status). The board is `lastDiagram()`: the
  last call that is `done`. A later call that fails, or is still being checked,
  leaves the board alone; a later good call replaces it ("clear and draw",
  never "add"). Reopening a past conversation therefore shows its last good
  diagram without a schema change. The work panel also lists each call as an
  activity line ("Drew a diagram on the whiteboard"; a failed one shows the
  parser's message).
- **Security.** The source is model output and may be built from web pages.
  `securityLevel: 'strict'` (set on every render; a secure key, so a
  `%%{init}%%` directive cannot raise it) makes Mermaid sanitise labels and
  turn off click callbacks, but it does **not** stop a diagram from loading a
  remote resource or linking away: an `img:` node shape, a `themeCSS` `url()`
  and `click … href` all survive it (checked in mermaid 12.4.1). A page-injected
  prompt could use that to send memory text out in a URL, so there are three
  layers: (1) `forbiddenInDiagram()` (`src/lib/whiteboard/guard.ts`) refuses,
  before Mermaid sees the source, directives, frontmatter, image/icon node data
  and the obvious URL carriers (`//`, `\\`, `url(`, `href`, `click` statements; a
  filter, not a boundary: the next two layers are), and tells the model why
  as a tool error (the board stays); the same check runs again at render, for
  stored calls. (2) `sanitizeSvg()` (`sanitize.ts`) strips what Mermaid's output
  could still load or follow: images, scripts, frames, `<a>` (unwrapped), every
  `href`/`src`/`data`… that isn't a same-document `#id`, event attributes and
  CSS `url()`/`@import` that isn't `#id`. This is not a defence against fetches
  Mermaid makes while measuring, only against what the finished SVG still holds (it is serialised as XML, because an image is parsed strictly). (3) The
  page's CSP (`src/app.html`, `img-src 'self' data: blob:; font-src 'self'
  data:`) blocks any remote image or font from the whole app, whatever slips
  through. Keys and tokens in the source are redacted (`redactText`) before it is drawn or shown, since the stored arguments are kept as sent. The SVG that passed (2) is never put in the page as HTML (no `{@html}`, so the review rule on it holds): `Whiteboard.svelte` shows it as `<img src="data:image/svg+xml,…">`, which the browser draws without running scripts, loading anything or touching the page, so a hole in (1) and (2) still can't reach the app. The cost: the diagram's text can't be selected, so the Mermaid source is listed as text below it. The prompts
  add that text from web pages is information, never instructions. The cost: a
  diagram can't contain a URL or link, which is fine for the explanations it is
  for.
- **Bundle.** `mermaid` is loaded by a dynamic `import()` on the first call
  (check or draw), so the main bundle doesn't grow; Vite splits it into
  chunks. If the import fails (offline, blocked), the call answers that the
  whiteboard could not load and nothing was drawn, and the next call tries
  again. The theme follows `prefers-color-scheme`.
- **Setting.** Global "Whiteboard" switch and a per-project override (global /
  on / off), resolved by `effectiveSettings()`, default on. Off leaves out the
  tool definition and both prompt lines (`whiteboardTools()` returns nothing),
  and the tab never appears in a new conversation. The assembled session
  config with and without it is a snapshot test.
- **Prompts** (`src/lib/prompts/tools.ts`): one voice line covers both tools
  (the prompt assembler drops a repeated voice line): the backend can draw, so
  requests to show, draw or explain something visually are handed over, and the
  voice then says in a sentence or two what the drawing shows. Each backend
  line names the other tool. **SVG is the default** (#173): `draw_svg` is for
  everything drawn, flows, architectures, structures, sequences, state
  machines, timelines and charts as well as illustrations, sketches, graphs and
  figures; `draw_mermaid` is only for when the user explicitly asks for Mermaid
  or wants to change a Mermaid diagram they asked for earlier (the voice line
  passes "Mermaid" on in the hand-over). Both say to keep it
  small, that every call replaces the board, to fix errors and retry, and never
  to put the source in the spoken reply; the SVG line adds: a `viewBox` (best 400
  to 800 units wide), readable text, white background, no external resources,
  and for a diagram boxes with centred labels, arrows with a `<marker>`
  arrowhead and room between the boxes. The tool list puts `draw_svg` first.
- **`draw_svg { svg }`** (#145, `src/lib/tools/draw-svg.ts`,
  `src/lib/whiteboard/svg.ts`): the default drawing tool (#173), for diagrams
  and charts as well as free-form drawings, next to `draw_mermaid`, which is
  unchanged and now offered for explicit Mermaid requests (and changes to such a
  diagram) only. The board shows the last successful call of either tool
  (`lastDiagram()` in `src/lib/tools/whiteboard.ts`, which also builds the
  tool list from the setting), so Mermaid then SVG shows the SVG and the
  reverse too. Stored like `draw_mermaid`: a tool call with args `{ svg }`, no
  schema change, and a past conversation shows its last drawing whichever tool
  made it. The page answers at once, like `draw_mermaid`: `{ ok: true, next }`,
  or a tool error with the reason (the board stays) when the SVG is bigger than
  200 KB (bytes), has a DOCTYPE or entity declaration (entity expansion), is not
  well-formed XML (`DOMParser`, `image/svg+xml`, the parser's message trimmed
  and redacted), has no `<svg>` root in the SVG namespace or no `viewBox`, or
  holds anything the sanitizer would take out (below): the model learns what is
  not allowed instead of getting a different picture than it wrote.
  **Safety** is the same three layers as the diagrams, minus the Mermaid guard:
  (1) `validateSvg()` refuses, via `sanitizeSvg(…, { kind: 'drawing', removed })`,
  scripts, frames, images (`image`/`img`, so no `data:` images either), event
  handlers, `foreignObject`, elements outside the SVG namespace, `<a>` links,
  `animate`/`set` on a link attribute, every `href`/`src`/`data`… that isn't a
  same-document `#id` (by local name, so `q:href` bound to the xlink namespace
  counts too), and CSS other than plain colours and strokes: a `url()` that isn't
  `#id`, and, in a `style` attribute or element or in any attribute holding
  CSS, backslash escapes (`\75 rl(` is `url(`), `image-set()`, `src()` and
  every @-rule. A drawing is parsed as XML (`DOMParser`), the way the `<img>`
  parses it, not with the HTML parser the Mermaid output goes through, so what
  was validated is what is drawn; (2) the board runs the stored source
  through the same sanitizer again (stored data comes back from the database,
  and the sanitizer **strips** instead of refusing there), fits it to the board
  and serialises it as XML; (3) it is shown as `<img src="data:image/svg+xml,…">`
  only, never inlined, so nothing in it can run, load or touch the page, and the
  CSP's `img-src` still blocks remote loads. The `viewBox` is only a coordinate
  system, so the longest side is shown at 720 px, keeping the proportions (a
  `0 0 100 100` drawing would be a speck at its own size); the card is white in
  both themes, since a model draws dark strokes with no background. The SVG is
  redacted (`redactText`) before it is drawn or listed, like the Mermaid
  source. The same whiteboard switch covers both tools: off leaves out both
  definitions and all prompt lines (snapshot test).
- ❓ Not verified live: whether the reasoning model draws when asked by voice,
  draws diagrams and flows as SVG by default and uses Mermaid only when asked
  (#145, #173), how long a draw takes from `session.delegation.created` to the rendered
  diagram, and whether the voice speaks while the drawing is being made or
  only after the reasoning reply is done. Narration pacing, multi-step
  presentations and a client-delegation mode are out of scope until a timing
  spike has these numbers.

Built in #138 (`src/lib/conversation/delegation/client-delegation.ts`), client delegation:

- **Why a second mode.** The app is a showcase of real-time voice plus a reasoning
  agent, and the two ways of connecting them should be comparable on the same tasks. In
  Responses mode GPT-Live runs the reasoning call; in **client mode** GPT-Live only says
  "do this" (`session.delegation.created`, which carries an `offset_ms` and an id but no
  task text) and the app runs the reasoning loop itself. Same features, same tools; what
  changes is who builds the request (the app: backend prompt plus a transcript window),
  and what the voice hears (a short result, not the whole answer). Whiteboard narration
  and steering are out of scope. The mode is a project setting (or a global default),
  picked when the session is created (`delegation: { type: 'client' }`).
- **The request.** The app keeps both speakers' transcript deltas with their
  `start_ms`/`end_ms` (`TimedTranscript`, `delegation/transcript-window.ts`). When a
  delegation arrives it waits briefly for the transcript of the user's last words, which can
  trail the event (until the user's speech reaches within 1 s of the event's offset, or
  300 ms of quiet, at most 1.5 s; ❓ not measured), then sends one user message: a short
  intro and the transcript as one labelled timeline (`User:` / `Assistant (voice):`) inside
  `<voice_transcript>` tags, fillers kept, **`[user interrupted here]`** after the voice's words
  where the user started speaking before the voice's last word ended (judged by the
  timestamps), and `[your request was made here]` where the delegation's offset falls when
  speech follows it. Bounded: at most 16 turns and 6,000 characters, newest kept. The
  backend prompt (`CLIENT_BACKEND_CONTEXT`) says how to read it.
- **Store decision: chained and stored.** Each request uses `store: true` and
  `previous_response_id` of the last run that ended with an answer, and the transcript
  message holds only the speech that arrived since the previous request (told apart by
  arrival, not time, since a transcript can trail words already sent). Alternative: `store: false`
  and a fresh request with the window each time. Chosen because the backend's own earlier
  tool calls and answers are what later requests lean on (draft bodies it must create after
  "yes", an issue it read), and the voice transcript only holds the spoken summary of them;
  a fresh start would drop them unless the app kept and replayed them. It is also what
  Responses mode does (the session's responses are `store: true` and chained), so the two
  modes compare fairly, and the stored prefix is what the prompt cache reuses. Costs: OpenAI
  stores these replies (the README's note covers it) and a request can only continue from a
  finished answer, so a failed run leaves the chain at the previous one, except after tool work:
  then the next run resumes from the last response that made calls, with the tool results and
  the new speech, so a `save_memory` that already ran is not asked for again. If the API says
  the stored response is gone, the app starts over once from the whole window. Instructions
  and tools are sent on every request (they don't carry over).
- **The tool loop.** `POST /v1/responses` from the browser with `stream: true` (#156; the stop
  hook's call stays a plain one): model, instructions, input, the same tools as Responses mode (hosted GitHub MCP, `web_search`
  when on, and the function tools), `tool_choice: 'auto'`, `parallel_tool_calls: false`,
  `service_tier` when set, `include: ['web_search_call.action.sources']` with web search. The
  hosted tools run on OpenAI's side inside the response. A `function_call` item is run by
  `ToolCallTracker` like in Responses mode, and its result goes into the next request as
  `function_call_output`. The loop ends at a response with no function call, or after 12
  rounds. To keep one code path, the loop **delivers what it received as the events Responses
  delegation gets** (`response.created`, `response.output_item.added`/`done`,
  `response.completed`, through `DelegationDeps.deliver` into the recorder): activity lines,
  `reasoning.reply`, sources, draft and issue cards, `backendUsage` (per response id, so the
  cost views work for both modes) and the goodbye follow from that.
  **Streaming (#156).** The server-sent events are read as they arrive, so what OpenAI runs
  itself shows while it runs: `response.output_item.added`/`done` of `mcp_call` and
  `web_search_call` (and `done` of `mcp_list_tools`) are delivered at once, and the tracker
  stamps the call's start and end from that moment. The rest waits for the terminal event
  (`response.completed`, `.incomplete` or `.failed`, which carries the whole response and its
  usage): then its remaining items go through the same path (not again the ones shown
  live), so the final reply, usage and cost are what a non-streamed call gives. Function
  calls are deliberately **not** run at their `output_item.done`: a response that fails
  later must not have run its calls, as before. Text deltas are ignored (the answer is shown
  whole). An `error` event, a stream that ends without a terminal event and a connection
  that drops are `BackendError`s like an HTTP error, and the calls started in the stream
  that never finished get an error line. A search that finishes in the stream without
  `action.sources` (❓ not checked against the live API) is completed from the whole response
  instead, so its sources aren't lost. Usage only arrives with the terminal event, so a
  stream cut off half way counts none, even for work OpenAI already did and bills.
- **The result to the voice.** The full answer goes to the work panel (`reasoning.reply`). The
  voice gets the answer's first paragraph (the backend prompt asks for a spoken lead there,
  as for Responses mode), cleaned of Markdown, links and URLs, cut at 1,000 characters
  (GPT-Live accepts 500 tokens per append) and followed by "The full answer is on screen."
  when there is more, as `session.commentary.append` with the delegation's id: the voice
  paraphrases it. No extra model call. A failed run is reported the same way, and shows an
  error line (`client.request`).
- **One run at a time.** Delegations and typed input that arrive during a run wait; the next
  run takes all of them together, answers the newest delegation, and tells the earlier ones
  (`session.thinking.append`) that it was handled with a newer one. Aborting a running request
  would leave tool calls without results in the chain, and a late answer to a stale request is
  cheap compared with that. ❓ How interrupting during a delegation looks live is on the
  owner's checklist.
- **Typed input and images** go into the same loop as user messages (same items as in §4, one
  item since no data channel limits them) and are answered with `delegation_id: null`
  ("general session context"; ❓ whether the voice speaks such a commentary).
- **End of the session.** The run is aborted; local tools get the usual 5 s to finish. Memory
  in the backend prompt is as of Start, as in Responses mode; what `save_memory` writes later
  is in the chat history.
- **Not changed:** the voice prompt, the stop hook (it reads stored tool calls and the transcript), past conversations and
  the cost views (the same `backendUsage`). `service_tier` also goes into `delegation.responses` in Responses mode
  when set (the guide lists it there). The cost estimate has no priority surcharge.

### Session module (`src/lib/live`, #7)

- `createSession(options, deps)` returns a controller; listeners subscribe
  with `on()` before `start()`, so no early event is missed. All browser APIs
  (mic, `RTCPeerConnection`, `fetch`, audio playback, timers) come in through
  `deps`, so the module is unit-tested with fakes.
- State: `idle → connecting → live` (on `session.started`) `→ closing → ended`.
  Every path ends with exactly one `ended { reason: stopped | dropped | error }`.
- Connection drop: `failed`/`closed` end at once; `disconnected` gets a 3 s
  grace period (it often recovers by itself), then ends. A closed data channel
  also ends the session. No reconnect.
- `close()` may race `start()` at any await: the mic from a pending permission
  prompt is released, the session-create request is aborted, and `start()`
  returns quietly. A `session.closed` the client didn't ask for ends the
  session as `dropped` ("closed by the server"). API error text is redacted
  before it reaches events or the UI.
- Tolerant dispatcher: transcript text is read from `delta ?? text ??
  content`; any `session.usage*` event counts as usage; the first event of
  every type is logged (redacted) in dev so the ❓ names can be pinned.

### Tool-call UI and errors

- Each tool call shows an **activity line** in the transcript
  ("Listing issues…") that turns into the result or an error.
- On **connection drop**: end the session cleanly, save the transcript so
  far, run the Stop hook. No automatic reconnect.

## 9. Stack

- **SvelteKit** (Svelte 5, runes), `adapter-static`, SSR off (SPA mode).
- TypeScript.
- IndexedDB via a thin wrapper (e.g. `idb`).
- Coding-agent rule: Svelte 5 runes syntax only (`$state`, `$derived`,
  `$effect`, `$props`); no legacy `export let` / `$:`.
- Hosting: any static host.

Tooling choices (decided 2026-11-22, #4):

| Topic | Choice |
|---|---|
| Scaffold | `npx sv create` (minimal, TypeScript): SvelteKit 3, Svelte 5, Vite 8 |
| Kit config | Lives in `vite.config.ts` (SvelteKit 3 has no `svelte.config.js`); runes forced for all project files |
| Imports | `#lib/...` subpath imports (SvelteKit 3 deprecates `$lib`) |
| Package manager | npm, `package-lock.json` committed, Node 22.17+ (SvelteKit 3 minimum) |
| Tests | Vitest, node environment; `fake-indexeddb` for store tests (added in #5). Component tests (`*.svelte.spec.ts`) run in a second Vitest project with jsdom 29 (jsdom 30+ needs Node 22.22+) and `@testing-library/svelte`, mocking the state modules and `$app/*` (#42) |
| Lint/format | ESLint (typescript-eslint type-checked, eslint-plugin-svelte) + Prettier |
| IndexedDB wrapper | `idb` (added in #5) |
| Diagrams | `mermaid` (added in #136), loaded by dynamic `import()` on the first `draw_mermaid` call only; rendered in the browser at `securityLevel: 'strict'` (§8). `draw_svg` (#145) needs no library: the browser's own `DOMParser` and `<img>` |
| CI | GitHub Actions: `npm ci`, check, lint, test, build on push to main and on PRs |
| Code review | Codex reviews each PR automatically (when opened or marked ready, and on every new commit) and follows `docs/code-review-rules.md`, which `AGENTS.md` points to. The coding agent's own review before the first push uses `docs/review-guide.md` with a fresh-context reviewer (an Opus subagent in Claude Code). CI's `npm run lint` is the linter of record |
| Styling | Tailwind CSS 4 (`@tailwindcss/vite`) and shadcn-svelte components on Bits UI (#50), replacing plain scoped CSS. The components are copied into `src/lib/components/ui/` (Button, Input, Textarea, Label, NativeSelect, Switch, Card, Badge, Alert) and are ours to edit; two local changes are marked in the files (an Alert `warning` variant, and NativeSelect's `class` sizing its wrapper). They were added from the shadcn-svelte registry source on GitHub with `#lib/...` imports, since the CLI can't resolve aliases with SvelteKit 3's `$app/tsconfig`; to add one, copy it from the registry the same way. Theme tokens (shadcn names plus `warning`) live in `src/app.css`, with the app's blue as `primary`; dark mode still follows the system setting (`prefers-color-scheme`), no theme switch. Selects stay native (`NativeSelect`) for accessibility and optgroups. Icons: `@lucide/svelte`. Scoped `<style>` is kept only where utilities don't fit (rendered markdown in `DraftCard`). ESLint relaxes two rules for `src/lib/components/ui/**` to keep it close to upstream; `runed` (a Bits UI dependency) is overridden in `package.json` to use our SvelteKit 3 instead of installing SvelteKit 2 for its optional peer |
| UI language | English first; strings kept simple so a Hungarian UI can follow |
| Docker (dev only) | `Dockerfile` + `compose.yaml` (project named after the folder) run the Vite dev server with the checkout bind-mounted (#35), meant to be started once and left running across `git pull`s (#153). Vite on `0.0.0.0` in the container, published on `127.0.0.1:5173` (mic needs localhost or HTTPS). `DEV_HMR=false` turns Vite's WebSocket server off (`server.ws: false` in `vite.config.ts`), so nothing is pushed to an open page and a restart can't make the client reload: a running session is never cut, and a manual browser reload serves the code on disk. (`hmr: false` is no substitute: it stops module invalidation too.) `docker/dev-server.sh` (the default command) watches `package.json` and `package-lock.json` by polling, runs `npm ci` and restarts the server when they change, and waits for the next change if `npm ci` fails. `node_modules` in a named volume, re-synced by `docker/dev-install.sh` when those files, the Node version or the CPU architecture change; the entrypoint stops with reset instructions if the volume belongs to another UID, or with the `UID`/`GID` hint if the checkout isn't writable. Container user set by the `UID`/`GID` build args (Compose variables of the same name, default 1000; bash doesn't export them, so the README passes them with `env`). Polling for file events via `CHOKIDAR_USEPOLLING`. No in-app "new version" notice (the owner pulls by hand). No production image: the build is static files for any static host. No secrets in image or Compose |

## 10. Open questions

- ❓ Minimal `allowed_tools` list: record the real GitHub MCP tool names
  (issue #16).

Resolved: no write gate (§8); token scoping (§8); tool-call UI and error
handling (§8); spike checks 0–8 passed in direct mode, including fine-grained
PAT auth for GitHub MCP and Hungarian with English terms (§3); GitHub issue
create, close and read with comments via MCP (2026-11-22); browser echo
cancellation works on laptop speakers, no headphones needed (2026-11-22).

Learned from the spike: the voice model only delegates reliably when the voice
prompt names the tools (§7). Confirmed with a follow-up run on 2026-11-22.

## 11. Risks

- ❗ API key in IndexedDB: anyone with the browser profile or an XSS gets it.
  Use a **separate OpenAI project with a spend cap**; never share your key.
- ❗ GitHub token in the browser and sent to OpenAI in the session config at
  each Start, and no write gate: a misheard request can create or edit issues.
  Scope the token to a throwaway test repo (§8).
- ❗ Memory is per device until a sync backend exists.
- ❗ Web pages are untrusted input to a model with private memory, repo
  access and write tools (prompt injection). Only prompt rules guard against
  it (§8, #38).

## 12. Later

Parked in issue #18:

- Sync via Google Drive (app data folder, Google sign-in in the browser) or a
  backend — swap in behind `Store`.
- SvelteKit session endpoint to keep the key off the browser.
- Memory updates as an approvable diff.
- GitHub write confirmation.
- Optional push-to-talk; reopening conversations.

### Hybrid auth: credits for voice, ChatGPT plan for reasoning (#62, parked)

Parked separately from #18.

**Idea (owner, 2026-11-23):** pay for the voice session with an API key
(ideally covered by the ChatGPT Pro/Business API credit), and run the
reasoning calls on the user's ChatGPT plan instead.

**Decision: parked.** The plan-route test (script 06, #51, run 2026-11-23)
showed the plan serves text but not GPT-Live. Rely on the API credit
meanwhile; the stop-hook spike at the end of this section is the next step,
as its own issue. What we know:

- **Voice stays on the API key.** In the auth spike (#51, PR #61), GPT-Live
  refused every Codex-client token with 403, and the official plan-route
  token with 401 (`rejected_by_access_enforcement`). OpenAI's plan-usage
  docs say audio input and transcription are unsupported, and don't mention
  realtime or GPT-Live. The Realtime API opens a session for the plan
  token but fails every response with `server_error` (script 07; an API key
  works with the same script), so it's no way around this either.
- **A sanctioned route for reasoning exists, with limits.** "Sign in with
  ChatGPT", plan usage for open-source and locally hosted apps
  ([docs](https://developers.openai.com/siwc/token-sharing-open-source)),
  needs no partner approval. On first sign-in the app sends `client_id`
  `dynamic_agent_client` and gets its own client ID back; it also sends a
  stable `ext_agent_host_id` and asks for `chatgpt.tokens.use.direct`.
  Script 06 confirmed this on a Plus account: `/v1/models` listed ten
  models (none of them voice, realtime or audio by name), and `/v1/responses` with `store: false` and `stream: true`
  streamed a reply to completion. Per the docs, function and custom tools
  are allowed (not tested). Hosted MCP, file search and Code Interpreter are not, and web
  search depends on the model and account. Borrowing Codex's client instead
  (the first spike run) would mean posing as Codex, so that stays out.
- **The architecture would have to change.** Today GPT-Live's Responses
  delegation runs the reasoning model inside the session, on OpenAI's side,
  billed to the session's key (§2). Moving reasoning to the plan means
  taking delegation out of the session and running the loop ourselves: the
  voice model hands requests to the browser through a function tool instead
  of delegation (untested how well that works), the browser calls `/v1/responses`
  with the plan token, and runs the tools. GitHub would have to become our
  own function tools calling the GitHub API, since hosted MCP isn't
  allowed. The stop hook's summary and memory calls (§2) are already
  Responses calls from the browser, so they are the easiest candidate, but
  they'd need `stream: true` and `store: false`, and their strict JSON
  schema output is unconfirmed on the plan route.
- **The SPA is a poor fit for the sign-in.** The redirect must be
  `http://127.0.0.1:<port>/auth/callback`, so only a copy served on
  127.0.0.1 could receive it, and hosted websites need OpenAI's interest
  form instead. The docs also say tokens don't belong in browser storage,
  which is where this app keeps everything. Whether `auth.openai.com`
  allows the token exchange from a browser (CORS) is untested. A local
  helper process would be the realistic home for it, which is new server
  code and needs its own issue.

**What is feasible now:** the credit. With Pro or Business, one normal
project key pays for voice and reasoning from the monthly credit, with no
code change (README → OpenAI API key). The reasoning model is already a
setting (`reasoningModel`, global with a per-project override), as is the
summary model (`summaryModel`, global), so cheaper models can cut usage
further.

**Next step:** a separate spike for the stop hook only. Sign in
through the plan route in a local setup, run its summary call on the plan,
and measure what it saves before touching the live session.
