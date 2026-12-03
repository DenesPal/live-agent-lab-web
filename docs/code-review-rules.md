# Code review rules

Rules for automated PR reviewers (Codex code review reads this file through
the pointer in [AGENTS.md](../AGENTS.md#code-review-rules)). The fresh-context
reviewer before the first push uses the longer checklist in
[review-guide.md](review-guide.md), which overlaps with these rules.

The app is a backend-less static SPA. It holds the user's OpenAI key and
GitHub token in the browser and lets a voice model act on GitHub and the web.
Model output, web pages, issue bodies, transcripts and memory are untrusted
text.

## By design, not findings

- The OpenAI key and GitHub token are stored in IndexedDB. Both go to OpenAI,
  or to the API base URL set in Settings. The GitHub token goes in the hosted
  MCP tool's headers at session start, when a project lists repositories and
  a token is set.
- The hosted GitHub MCP tool runs with `require_approval: 'never'`, so writes
  have no approval gate. It can reach every repository the token covers; the
  token's scope is the hard limit ([architecture.md](architecture.md) §8).
- There is no server: no auth, rate limiting or server-side validation to ask
  for.

## Treat as P1

- **Secrets:** a key or token reaches a log, an error message, a URL, the UI,
  a tool argument or any store other than the settings fields meant for it,
  without `redactText`/`redactSecret` (`src/lib/redact.ts`). Redaction must
  happen before truncation. A real-looking key in the diff (`sk-`,
  `gh[pousr]_`, `github_pat_`) outside obvious fakes in `*.spec.ts`.
- **HTML and links:** `{@html}` on anything other than the output of
  `src/lib/markdown.ts`, or a change there that lets raw HTML through.
  Links must be absolute `http(s)` with `target="_blank"` and
  `rel="noopener noreferrer"`. No `javascript:` or `data:` URLs, and no
  remote images from model output.
- **Wider model reach:** new entries in `GITHUB_ALLOWED_TOOLS`
  (`src/lib/tools/github.ts`), a new write tool, a `require_approval`
  change, a tool argument that isn't validated and bounded (`draft_issues`
  and `show_issue` must resolve `repo` against the project's repo list), a
  URL, link or tool argument built from web, issue or memory text that could
  carry memory, keys or repo data out, or untrusted text placed in the
  instructions of a prompt in `src/lib/prompts/` without the existing tag
  fencing.
- **Data loss:** an IndexedDB schema or shape change in `src/lib/store`
  without an upgrade path that keeps existing data. Renaming the database
  (`DB_NAME`) counts as one.
- **Session robustness:** in `src/lib/live`, an unknown API event that throws
  instead of being logged once, an event shape that disagrees with
  `docs/gpt-live-protocol.md`, or a `.svelte` import or DOM use beyond WebRTC
  and audio (the module stays independent of UI). A dropped connection or
  HTTP error that loses the transcript or leaves the session or a tool call
  hanging.
- **Races:** a late response that overwrites newer state (model lists, the
  stop hook, memory writes outside `src/lib/state/memory.svelte.ts`, project
  switches). Renaming the Web Lock prefixes in
  `src/lib/conversation/locks.ts` breaks cross-tab locking while old and new
  tabs are open.
- **Project rules:** Svelte 4 syntax (`export let`, `$:`, `on:click`,
  `createEventDispatcher`, `<slot>`); server code (`+server.ts`,
  `+page.server.ts`, `hooks.server.ts`) the linked issue didn't ask for;
  `any` in `src/lib/live` or `src/lib/store`; direct IndexedDB or
  `localStorage` access outside `src/lib/store`; model names hard-coded
  outside the defaults and price tables; prompt texts inline in components
  instead of `src/lib/prompts/`; `$lib` imports or `#lib/...` imports without
  the file extension (ESLint doesn't check this).
- **Tooling and containers:** `package.json` `engines`, the CI Node version
  and the Docker base image out of step (`.npmrc` has `engine-strict`).
  Secrets in the Dockerfile, `compose.yaml` or images, or a build context
  that `.dockerignore` no longer keeps minimal.
- **Docs drift:** a changed design decision (storage, tools, session flow,
  routing, tooling) without a matching change to `docs/architecture.md` in
  the same PR.

## Not worth a comment

Formatting and lint issues that Prettier, ESLint or `svelte-check` already
enforce. Vendored shadcn-svelte components in `src/lib/components/ui/`.
Snapshot files and `package-lock.json`.
