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

## Set up your keys

The app needs an OpenAI API key; a GitHub token is optional. You paste both in
**Settings** (the link at the bottom of the sidebar), and they stay in this browser.
Screens change often, so the steps below link the official docs (checked
2026-11-23).

### 1. OpenAI API key

- **API, not ChatGPT.** Keys come from the OpenAI Platform,
  [platform.openai.com](https://platform.openai.com), which is billed
  separately: a ChatGPT Plus or Pro plan does not pay for API usage
  ([help](https://help.openai.com/en/articles/8156019)). Sign in with the same
  account if you like, but the Platform has its own billing.
- **Add credit.** Platform → Settings →
  [Billing](https://platform.openai.com/settings/organization/billing): add a
  payment method and buy prepaid credits. The first purchase also moves the organization from the Free
  tier to Tier 1, which raises rate limits
  ([usage tiers](https://developers.openai.com/api/docs/guides/rate-limits)).
- **Create a project for this app.** Use the project picker at the top left →
  **Create project** (organization owners only)
  ([projects](https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform)).
  A separate project keeps its spend, limits and keys apart from anything else.
- **Create a service account and its key.** In the project's settings, add a
  service account (under **Members** or **Service accounts**, depending on the
  console) and copy the key: it is shown only once. A service account key
  belongs to the project, not to a person, so it keeps working if a team member
  leaves ([API keys](https://developers.openai.com/api/docs/guides/api-keys)).
  Leave its permissions on **All**: the app needs GPT-Live sessions and the
  Responses API, and restricted keys are untested here.
- **Cap the spend.** Project settings → **Limits**: set a monthly spend limit
  and turn on **Enforce a hard limit** (alerts alone don't stop anything)
  ([spend limits](https://developers.openai.com/api/docs/guides/spend-limits)).
- **Check model access.** On the same **Limits** page, make sure the project may
  use the models named in Settings (by default `gpt-live-1.1` for voice and
  `gpt-6-luna` for reasoning and summaries). Rate limits per model are under
  organization **Limits** ([rate limits](https://developers.openai.com/api/docs/guides/rate-limits)).
- **Paste it in the app.** Settings → OpenAI → **OpenAI API key** (`sk-…`),
  then **Save**.

OpenAI advises against putting keys in browser code. This app does it by
design (there is no backend), so treat the key as exposed to anyone who can use
this browser profile: a dedicated project, a hard spend limit, and a new key if
in doubt. **Clear all data** in Settings removes it.

### 2. GitHub token (optional)

Only needed if you want the colleague to read and create issues. Without it,
issue drafts are cards to copy. The app calls GitHub's remote MCP server
(`https://api.githubcopilot.com/mcp/`) through OpenAI with your token
([GitHub MCP server](https://docs.github.com/en/copilot/how-tos/provide-context/use-mcp-in-your-ide/set-up-the-github-mcp-server)).

- **Create a fine-grained token.** GitHub → profile picture → **Settings** →
  **Developer settings** → **Personal access tokens** → **Fine-grained tokens**
  → **Generate new token**
  ([docs](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)).
  Pick an expiration and the repositories' owner as **Resource owner**.
- **Limit it.** **Repository access** → **Only select repositories**, and pick
  only the repos you'll list in the app (a test repo is a good start).
  Permissions: **Issues: Read and write**, **Contents: Read-only**; Metadata
  becomes read-only automatically; leave everything else at no access. The model
  edits issues without asking first, so this scope is the real safety limit.
- **Organization repos** may need an owner to approve the token; until then it
  only sees public data.
- **Paste it in the app.** Settings → GitHub → **GitHub token**
  (`github_pat_…`), then **Save**. Then open a project's settings and list its
  repositories as `owner/name`, one per line; the GitHub tools only switch on
  when both are set.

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
