# svelte-gpt-live — agent instructions

Voice "planning colleague": a backend-less SvelteKit app that talks to OpenAI
GPT-Live over WebRTC straight from the browser.

## Read first

- `docs/handoff.md`: where things stand and why
- `docs/architecture.md`: decisions (the source of truth for design)
- `docs/gpt-live-protocol.md`: API calls and event shapes that worked
- `docs/roadmap.md`: milestones → GitHub issues (#3 M1, #9 M2, #10 M3)

Work from the GitHub issues, in roadmap order. One issue per branch and PR;
reference the issue (`Closes #N`).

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
- Unknown API events: log once in dev, never throw.
- Keep `spike/` untouched and uncommitted.
- When a decision changes, update `docs/architecture.md` in the same PR.

## Commands

`npm run dev`, `npm run check`, `npm run lint`, `npm test`, `npm run build`
(`npm run format` fixes formatting). Run check, lint and test before every
commit; CI runs all five on every PR.

Import project modules with `#lib/...` (SvelteKit 3 subpath imports) and the
file extension (`#lib/store/index.ts`, `#lib/state/settings.svelte.ts`), not
`$lib`.
