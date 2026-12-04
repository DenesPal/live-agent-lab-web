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
   your Codex fixes (or in a push of its own if there are none). Don't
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
5. **Wait for Codex, then apply its review in one push.** Codex reviews a PR
   automatically when it is opened or marked ready for review and on every
   new commit, following [Code Review Rules](#code-review-rules). A review
   takes a few minutes. Its "Codex Review Summary" comment on the PR shows
   the status and the commit it covers; don't call the PR ready until that
   comment says Completed for your latest commit. Findings come as inline
   comments with a P1 or P2 badge; no findings means a 👍 reaction on the PR.
   Fix all real findings in a single push; don't push small follow-ups one
   by one. A finding that is out of date (a later commit already fixed it) or
   wrong gets a reply with the reason (and its thread resolved), and your PR
   report names it. If a review never starts, comment `@codex review` once.
6. **Never merge.** Report the PR with the review outcome, Codex and CI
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
  covers the latest commit, Codex's review of the latest commit is Completed
  and each of its findings is fixed or answered with a reason, CI is green
  on the latest commit and the branch is up to date with `main`. "Covers the
  latest commit" means every commit since the fresh-context review is either
  a merge of `main` without conflict edits or a fix that doesn't change
  behaviour. Otherwise send the PR back with what's missing.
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

Automated PR reviewers (Codex code review and similar) follow
[`docs/code-review-rules.md`](docs/code-review-rules.md): what is by design,
what to treat as P1 and what isn't worth a comment. Don't copy those rules
here. Before reviewing, read that file; it is part of these rules. The
fresh-context reviewer before the first push uses
[`docs/review-guide.md`](docs/review-guide.md) instead.

## Commands

`npm run dev`, `npm run check`, `npm run lint`, `npm test`, `npm run build`
(`npm run format` fixes formatting). Run check, lint and test before every
commit, and build before every push; CI runs check, lint, test and build on
every PR.

Import project modules with `#lib/...` (SvelteKit 3 subpath imports) and the
file extension (`#lib/store/index.ts`, `#lib/state/settings.svelte.ts`), not
`$lib`.
