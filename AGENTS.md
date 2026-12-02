# live-agent-lab-web — agent instructions

Voice "planning colleague": a backend-less SvelteKit app that talks to OpenAI
GPT-Live over WebRTC straight from the browser.

## Read first

- `docs/architecture.md`: decisions (the source of truth for design)
- `docs/gpt-live-protocol.md`: API calls and event shapes that worked
- `docs/handoff.md` and `docs/roadmap.md`: where things stand, and milestones
  → GitHub issues (#3 M1, #9 M2, #10 M3). Both are git-ignored working notes,
  so a fresh clone won't have them; the GitHub issues are then the plan.

**If you are the fresh-context reviewer before the first push** (workflow
step 4), follow [`docs/review-guide.md`](docs/review-guide.md). Automated PR
reviewers follow [Code Review Rules](#code-review-rules). The workflow below
is for coding agents.

## Workflow

Several agents work on this repo at the same time, one issue each. This is
the loop that works:

1. **One issue, one branch, one PR.** Take issues in roadmap order unless
   told otherwise. Read the issue and its comments first, and put
   `Closes #N` in the PR body. Stay inside the issue's scope, since
   other agents are editing other files in parallel. Anything else you find
   goes into a new issue, not into your PR.
2. **Start from the latest `main`.** Before you report the PR as ready,
   merge `main` into your branch again if it moved, in the same push as
   your CodeRabbit fixes (or in a push of its own if there are none). Don't
   rebase or force-push a branch that already has a PR.
3. **Verify locally before pushing.** `npm run check`, `npm run lint`,
   `npm test` and `npm run build` must all pass. Browser-test UI changes on
   the built app (`npm run build && npm run preview`), for example with
   Playwright (not a project dependency; don't add it). Where api.openai.com
   is unreachable (the Claude Code cloud sandbox blocks it), stub
   `getUserMedia` and `RTCPeerConnection` and route `/v1/live/sessions` and
   `/v1/responses` instead of calling the API.
4. **Review before the first push.** Commit, then have a reviewer with a
   fresh context review the branch's own changes
   (`git fetch origin && git diff origin/main...HEAD`; three dots, so other
   agents' merges into `main` don't show up as reverted). In Claude Code
   that is an Opus subagent, elsewhere a new session on the strongest model
   you have. Tell it to read `docs/review-guide.md`, and give it the diff,
   the issue text and this file, not your own reasoning, so it isn't
   anchored on it. Fix everything it finds; if you disagree with a finding,
   say why in the PR. Then push once and open the PR.
5. **Apply CodeRabbit's review in one push.** CodeRabbit reviews a PR
   automatically once, when it is opened or marked ready for review
   (`auto_incremental_review` is off, so later pushes are not reviewed). It
   is rate-limited (about 10 reviews an hour across all PRs on the current
   plan) and paid, so wait for that review, then fix all its findings in a
   single push; don't push small follow-ups one by one. If that push, or
   any later one, changes logic (not nits, tests or docs), comment
   `@coderabbitai review` once on it to get a re-review. The `path_filters`
   in `.coderabbit.yaml` exclude `docs/` and some generated or vendored
   files, so a PR whose changed files are all excluded gets no CodeRabbit
   review and doesn't wait for one.
6. **Never merge.** Report the PR with the review outcome, CodeRabbit and CI
   status, and what wasn't verified live (anything that needs a real key, a
   microphone or api.openai.com). Only the owner, or a coordinating agent
   the owner has told to merge, squash-merges.

### Coordinating other agents

When you hand issues to other agents instead of coding yourself:

- File a GitHub issue for every significant change before work starts.
- Plan parallel waves. Issues that touch the same files (for example
  `src/lib/conversation/stop-hook.ts`, `src/lib/components/Sidebar.svelte`
  or `src/lib/live/session.ts`) run one after another.
- Give each agent one issue, the files it may touch, and what is already
  decided, so it doesn't have to ask.
- Merge only when the PR's own changes have had a fresh-context review that
  covers the latest commit, CodeRabbit has done its first (automatic)
  review with its findings addressed (unless every changed file is
  excluded by `path_filters` in `.coderabbit.yaml`, such as a PR that only
  touches `docs/`), CI is green on the latest commit and the branch is up
  to date with `main`. "Covers the latest commit" means every commit since that review
  is either a merge of `main` without conflict edits or a CodeRabbit fix
  that doesn't change behaviour. CodeRabbit does not have to review the
  latest commit; it only does when the coding agent commented
  `@coderabbitai review` after significant logic changes, and then that
  review must be in too. Otherwise send the PR back with what's missing.
- After each wave, update `docs/handoff.md` (local and git-ignored; create
  it if missing, never commit it) and collect open questions for the owner
  into one message.

## Rules

- **Svelte 5 runes only:** `$state`, `$derived`, `$effect`, `$props`,
  `{#snippet}`, `onclick={…}`. Never `export let`, `$:`, `on:click`,
  `createEventDispatcher` or `<slot>`.
- SvelteKit as a static SPA: `adapter-static`, `ssr = false`,
  `fallback: 'index.html'`. No server code (no `+page.server.ts`,
  `+server.ts`) unless an issue asks for it.
- TypeScript strict. No `any` in `src/lib/live` or `src/lib/store`.
- All persistence goes through the `Store` interface (`src/lib/store`); no
  direct IndexedDB or localStorage access from components.
- The GPT-Live session logic lives in `src/lib/live`, independent of UI.
- Prompt texts live in `src/lib/prompts/`, not inline in components.
- Model names are settings, never hard-coded beyond defaults.
- Never log API keys or tokens; redact them in debug output.
- Never commit or print secrets, including in commit messages, PR text and
  issue comments. Before pushing, check `git diff origin/main...HEAD` for
  key prefixes (`sk-`, `gh[pousr]_`, `github_pat_`, as in
  `src/lib/redact.ts`); obvious fakes in `*.spec.ts` are fine.
- Unknown API events: log once in dev, never throw.
- Keep `spike/` untouched and uncommitted.
- No AI-tool attribution in commits, PRs or GitHub comments: no
  `Co-Authored-By`/`Claude-Session` trailers, "Generated with …" footers or
  session links (`.claude/settings.json` turns it off for Claude Code).
- When a decision changes, update `docs/architecture.md` in the same PR.

## Code Review Rules

Rules for automated PR reviewers (Codex code review reads this section). The
fresh-context reviewer before the first push uses the longer checklist in
[`docs/review-guide.md`](docs/review-guide.md), which these rules summarise.

The app is a backend-less static SPA. It holds the user's OpenAI key and
GitHub token in the browser and lets a voice model act on GitHub and the web.
Model output, web pages, issue bodies, transcripts and memory are untrusted
text.

### By design, not findings

- The OpenAI key and GitHub token are stored in IndexedDB. Both go to OpenAI,
  or to the API base URL set in Settings. The GitHub token goes in the hosted
  MCP tool's headers at session start, when a project lists repositories and
  a token is set.
- The hosted GitHub MCP tool runs with `require_approval: 'never'`, so writes
  have no approval gate. It can reach every repository the token covers; the
  token's scope is the hard limit (`docs/architecture.md` §8).
- There is no server: no auth, rate limiting or server-side validation to ask
  for.

### Treat as P1

- **Secrets:** a key or token reaches a log, an error message, a URL, the UI,
  a tool argument or any store other than the settings fields meant for it,
  without `redactText`/`redactSecret` (`src/lib/redact.ts`). Redaction must
  happen before truncation. A real-looking key in the diff (`sk-`,
  `gh[pousr]_`, `github_pat_`) outside obvious fakes in `*.spec.ts`.
- **HTML and links:** `{@html}` on anything other than the output of
  `src/lib/markdown.ts`, or a change there that lets raw HTML through.
  Links must be absolute `http(s)` with `target="_blank"` and
  `rel="noopener noreferrer"`. No
  `javascript:` or `data:` URLs, and no remote images from model output.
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
  and audio (the module stays independent of UI). A dropped connection or HTTP error that loses
  the transcript or leaves the session or a tool call hanging.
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

### Not worth a comment

Formatting and lint issues that Prettier, ESLint or `svelte-check` already
enforce. Vendored shadcn-svelte components in `src/lib/components/ui/`.
Snapshot files and `package-lock.json`.

## Commands

`npm run dev`, `npm run check`, `npm run lint`, `npm test`, `npm run build`
(`npm run format` fixes formatting). Run check, lint and test before every
commit, and build before every push; CI runs check, lint, test and build on
every PR.

Import project modules with `#lib/...` (SvelteKit 3 subpath imports) and the
file extension (`#lib/store/index.ts`, `#lib/state/settings.svelte.ts`), not
`$lib`.
