# Review guide

Instructions for the fresh-context agent that reviews a diff before it is
pushed (step 4 of the workflow in [AGENTS.md](../AGENTS.md)). Review the diff
against the issue; you don't need the author's reasoning.

## What good means here

A backend-less SvelteKit SPA that holds the user's OpenAI key and GitHub
token in the browser and lets a voice model act on GitHub and the web. So the
bar is: secrets never leave the places they must go, model and web output is
untrusted text, and the app behaves predictably when requests race, fail or
come back late. Small, readable changes that match
[architecture.md](architecture.md) beat clever ones.

## What to check

Each item is something a review on this repo has caught before, or a
standing rule from `AGENTS.md`.

### Security

1. **Rendered HTML.** Model, transcript, issue and web text is escaped.
   Markdown goes through `src/lib/markdown.ts`, never a raw `marked` call or
   `{@html}` on unescaped input. marked passes raw HTML through, and text
   after an inline `<code>` or `<script>` tag unescaped.
2. **Links.** Only absolute `http(s)` targets, with `target="_blank"` and
   `rel="noopener noreferrer"`. No `javascript:` or `data:` URLs, and no
   remote images loaded from model output.
3. **Secrets in output.** Keys and tokens never reach logs, error messages,
   PR text or the UI unredacted. Error bodies from the API are
   passed through `redactText` **before** they are truncated, since a cut
   can split a key so the pattern no longer matches.
4. **Untrusted content and tools.** Web pages, search results and issue
   bodies can carry prompt injection, and GitHub writes have no approval
   gate in the PoC (architecture.md §8). A diff must not widen that: no new
   entries in `GITHUB_ALLOWED_TOOLS`, no new write tools or
   `require_approval` changes, and no tool arguments or URLs built from web
   text that could carry memory, keys or repo names out.
5. **Stored data.** Everything goes through the `Store` interface. Schema or
   shape changes need an IndexedDB upgrade path that keeps existing data.
   Nothing secret is stored beyond the settings fields meant for it.

### Correctness

6. **Races and stale results.** When requests can overlap (typing, model
   switches, list refreshes, the stop hook), the newest request must win and
   a late response must not overwrite newer state. Look for responses or
   caches keyed too loosely, and for state that survives a project switch.
7. **Failure paths.** A dropped connection, an HTTP error or a refused tool
   call ends cleanly, keeps the transcript and shows an activity line.
   Unknown API events are logged once in dev and never throw.
8. **UX regressions.** Behaviour the issue didn't ask to change stays the
   same: panels that open or collapse on their own, focus, scroll position,
   what an auto-open does on reload or on a past conversation.
9. **Tests prove the change.** A fix has a test that fails without it. UI
   changes have a component test or a browser check of the built app.

### Project rules

10. **The Rules in `AGENTS.md` hold.** In particular: Svelte 5 runes only,
    static SPA with no server code, no `any` in `src/lib/live` or
    `src/lib/store`, `#lib/...` imports with the file extension, model names
    as settings, prompt texts in `src/lib/prompts/`.
11. **Tooling.** `package.json` `engines`, the CI Node version, the Docker
    base image and lockfile stay in step (`.npmrc` has `engine-strict`).
12. **Scope and docs.** The diff stays inside its issue. A changed decision
    updates `docs/architecture.md` in the same PR. `spike/` is untouched.

## How to report

A blocker is a security item, a broken rule, a bug, or a behaviour change
the issue didn't ask for; the rest are nits. Rank findings most severe
first. For each: file and line, what goes wrong
and the input or state that triggers it, and a suggested fix. Say when a
finding is a guess you couldn't confirm from the code. Skip style points that
Prettier or ESLint already enforce.

End with one verdict line:

- `Verdict: blockers` followed by the numbers of the findings that must be
  fixed before pushing, or
- `Verdict: nits only` when nothing blocks, or
- `Verdict: clean` when there is nothing to change.
