# svelte-gpt-live

A voice "planning colleague": talk a project through in real time with OpenAI
GPT-Live, straight from the browser. Backend-less SvelteKit SPA; each user
pastes their own OpenAI key in Settings and everything is stored in the
browser (IndexedDB).

Design and decisions: [docs/architecture.md](docs/architecture.md). API notes:
[docs/gpt-live-protocol.md](docs/gpt-live-protocol.md). Rules for coding
agents: [AGENTS.md](AGENTS.md).

> ⚠️ Your OpenAI key is stored in this browser. Use a separate OpenAI project
> with a spend cap, and never share the key.

## Requirements

- Node.js 22.17 or newer, npm.
- A Chromium-based browser or Firefox. The microphone only works on
  `localhost` or over HTTPS.

## Develop

```sh
npm install
npm run dev          # http://localhost:5173
```

## Checks

Run these before every commit (CI runs the same on every push and PR):

```sh
npm run check        # svelte-check + TypeScript
npm run lint         # Prettier + ESLint
npm test             # Vitest unit tests
npm run build        # static site in build/
```

`npm run format` fixes formatting.

## Build and host

`npm run build` writes a static single-page app to `build/` (adapter-static,
SSR off, `index.html` as the fallback for every route). Serve it from any
static host that rewrites unknown paths to `index.html`, or try it locally
with `npm run preview`.
