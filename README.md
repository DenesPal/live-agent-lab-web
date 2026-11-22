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

## Develop in Docker

If you'd rather not install Node, run the dev server in a container. It
bind-mounts this checkout, so edits on your machine hot-reload in the browser.

```sh
docker compose up    # http://localhost:5173, Ctrl+C to stop
```

- The port is published on `127.0.0.1` only. Open it as `localhost`: the
  microphone works there, but not over plain http on a LAN address.
  `DEV_PORT=5174 docker compose up` picks another host port.
- `node_modules` lives in a Docker volume, not in your checkout. When
  `package-lock.json` changes, the container runs `npm ci` on its next start.
- Linux: the container user is UID/GID 1000. If yours differ (`id -u`), run
  `DEV_UID=$(id -u) DEV_GID=$(id -g) docker compose up --build`, so the
  `.svelte-kit/` folder the dev server writes into the checkout is yours. If
  you change the UID after a run, reset first:
  `docker compose down -v && sudo rm -rf .svelte-kit` (the container says so when
  it detects this). Docker also creates an empty, root-owned `node_modules/`
  here as a mount point; `rmdir node_modules` if you later want to run npm on
  the host. Rootless Docker and Podman remap user IDs, so writes into the
  checkout may fail there (Podman: add `userns_mode: keep-id`).
- If edits don't reload (Docker Desktop with the code on a Windows drive,
  network shares), use polling: `CHOKIDAR_USEPOLLING=true docker compose up`.
- The `VAR=value docker compose up` form is for POSIX shells. In PowerShell
  use `$env:CHOKIDAR_USEPOLLING='true'`, or put the settings (`DEV_PORT`,
  `DEV_UID`, `DEV_GID`, `CHOKIDAR_USEPOLLING`) in a `.env` file next to
  `compose.yaml`; it is git-ignored. Never put API keys there.
- Run the checks in the container the same way, for example
  `docker compose run --rm dev npm test`.
- `docker compose down -v` removes the container and the `node_modules`
  volume. The Compose project is named after the folder, so separate
  checkouts (or worktrees) get separate containers and volumes.

No API keys go into the image or the Compose file: the app asks for your key
in Settings and keeps it in the browser.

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
