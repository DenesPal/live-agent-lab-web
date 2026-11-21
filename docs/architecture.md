# svelte-gpt-live — architecture (PoC)

Status: draft, 2026-11-21. Supersedes nothing yet; derived from the
[prototype plan](https://claude.ai/artifact/KCC45R4NAUMttHf1mvyT4Z) and the
[architecture options](https://claude.ai/artifact/ByVnmpzzVMBaCzyuV2TBFH).

## 1. Goal and scope

A voice "planning colleague": a ChatGPT/Claude-style web app where you talk a
project through in real time, the app remembers per project, and can work with
GitHub.

The PoC is **backend-less**, for personal use or one friend:

- Static SvelteKit app, no server.
- Each user pastes **their own** OpenAI API key (and GitHub token) in Settings.
- All state lives in the browser.

Out of scope for the PoC: multi-user, hosted backend, mobile, cross-device sync,
reopening conversations, cost optimisation.

## 2. Architecture choice

Closest to **option B** of the options doc, minus the session route:

```
Browser (SvelteKit SPA)
 ├─ WebRTC audio + data channel ──► OpenAI GPT-Live (voice model)
 │                                    └─ Responses delegation ─► reasoning model
 │                                         ├─ function tools ─► back to browser (data channel)
 │                                         └─ hosted MCP tool ─► GitHub MCP server
 ├─ fetch: session create (SDP offer → answer) with user's key
 ├─ fetch: post-session summary / memory update (Responses API)
 └─ IndexedDB (projects, conversations, transcripts, memory, settings)
```

- **Function tools** (e.g. `save_memory`) arrive on the browser's data channel;
  the page executes them and returns results.
- **GitHub** runs as a hosted MCP tool on OpenAI's side, in the same tool list
  as the function tools. The GitHub token is sent in the session config.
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

## 4. UI

ChatGPT/Claude-like layout:

- **Left sidebar:** projects, each a folder of conversations; settings entry.
- **Centre:** new conversation; live transcript (captions from the data
  channel, both speakers); issue **draft cards** inline in the transcript.
- **Controls:** **Start** and **Stop** session buttons. Hands-free by default
  (GPT-Live does turn detection). No push-to-talk in the PoC.
- **Memory view:** global and project memory, viewable and editable.
- Past conversations are **read-only**; no reopening/continuing.

## 5. Data model

Stored in **IndexedDB** (localStorage is ~5 MB and synchronous), behind a
storage interface so Google Drive or a backend can replace it later.

| Entity | Fields (initial) |
|---|---|
| `settings` (global) | openaiKey, githubToken, voice, uiLanguage, globalInstructions, defaultReasoningModel, defaultConversationLanguage |
| `project` | id, name, repos[], instructions, reasoningModel?, conversationLanguage?, createdAt |
| `memory` | scope (`global` or projectId), body (markdown document), updatedAt |
| `conversation` | id, projectId, startedAt, endedAt, summary, usage |
| `transcriptFragment` | conversationId, speaker, startMs, endMs, text |
| `issueDraft` | id, conversationId, repo, title, body, status, githubNumber? |

Project-level `reasoningModel` and `conversationLanguage` override the global
defaults when set.

```ts
interface Store {
  getSettings(): Promise<Settings>;
  saveSettings(s: Settings): Promise<void>;
  listProjects(): Promise<Project[]>;
  saveProject(p: Project): Promise<void>;
  getMemory(scope: 'global' | string): Promise<Memory>;
  saveMemory(m: Memory): Promise<void>;
  listConversations(projectId: string): Promise<Conversation[]>;
  saveConversation(c: Conversation): Promise<void>;
  appendFragment(f: TranscriptFragment): Promise<void>;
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

## 7. Prompt assembly (on Start)

| Prompt | Contents |
|---|---|
| **Voice prompt** (short) | persona, conversation style (backchannel, interruptions, when to delegate), project name, brief recap |
| **Backend prompt** | global instructions, project instructions, full global + project memory, repo list, how to use `save_memory` and GitHub tools |

## 8. Tools

| Tool | Runs | Notes |
|---|---|---|
| `save_memory` | browser (function tool) | scope project/global |
| `draft_issues` | browser (function tool) | shows draft cards |
| GitHub MCP | OpenAI (hosted MCP) | read issues/milestones; writes gated |

❗ Write gate for GitHub creation is still open (see §10): with hosted MCP the
browser doesn't execute the write, so confirmation must come from MCP
approval settings or by routing writes through a browser function tool.

## 9. Stack

- **SvelteKit** (Svelte 5, runes), `adapter-static`, SSR off (SPA mode).
- TypeScript.
- IndexedDB via a thin wrapper (e.g. `idb`).
- Coding-agent rule: Svelte 5 runes syntax only (`$state`, `$derived`,
  `$effect`, `$props`); no legacy `export let` / `$:`.
- Hosting: any static host.

## 10. Open questions

- ❓ Spike results (§3).
- ❓ GitHub write confirmation with hosted MCP (approval mode vs. browser-side
  create tool).
- ❓ GitHub's MCP server auth from OpenAI's side with a fine-grained PAT.
- ❓ UI during tool calls; error handling and reconnects.
- ❓ Hungarian with English technical terms (test at spike).

## 11. Risks

- ❗ API key in IndexedDB: anyone with the browser profile or an XSS gets it.
  Use a **separate OpenAI project with a spend cap**; never share your key.
- ❗ GitHub token in the browser and in session config: scope it to test repos.
- ❗ Memory is per device until a sync backend exists.

## 12. Later

- Sync via Google Drive (app data folder, Google sign-in in the browser) or a
  backend — swap in behind `Store`.
- SvelteKit session endpoint to keep the key off the browser.
- Memory updates as an approvable diff.
- Optional push-to-talk.
