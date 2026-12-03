# live-agent-lab-web

A voice "planning colleague": talk a project through in real time with OpenAI
GPT-Live, straight from the browser. Backend-less SvelteKit SPA; each user
pastes their own OpenAI key in Settings and everything is stored in the
browser (IndexedDB).

Design and decisions: [docs/architecture.md](docs/architecture.md). API notes:
[docs/gpt-live-protocol.md](docs/gpt-live-protocol.md). Rules for coding
agents: [AGENTS.md](AGENTS.md).

> ⚠️ Your OpenAI key is stored in this browser. Use a separate OpenAI project
> with a spend cap, and never share the key.

The app has no server of its own, but data still leaves the browser. OpenAI
receives:

- **Every request:** your OpenAI key.
- **At Start:** your instructions, project and repository names, memory and
  the last summary. If a project lists GitHub repositories and a token is set,
  also your GitHub token, because OpenAI makes the GitHub calls.
- **While talking:** your voice, the results of the colleague's tools, and
  any text or images you type or paste into the conversation.
  OpenAI stores the colleague's replies during the session under its usual
  retention.
  In a project set to client delegation (Project settings, Delegation mode)
  your browser sends the colleague's requests itself: the same data, plus a
  window of the voice transcript, with the key, and OpenAI stores those
  replies too.
- **Afterwards** (or on the next app open, if a reload cut the conversation
  off): the transcript and memory, to write the summary and update memory.
  That request tells OpenAI not to store the response; its usual
  abuse-monitoring retention still applies.

Web searches also run on OpenAI's side. If you change the API base URL in
Settings, that server gets the requests instead, and your voice goes wherever
its reply to the session setup points (usually OpenAI).

## Requirements

- Node.js 22.17 or newer, npm.
- A Chromium-based browser or Firefox. The microphone only works on
  `localhost` or over HTTPS.

## Set up your keys

The app needs an OpenAI API key; a GitHub token is optional. You paste both in
**Settings** (the link at the bottom of the sidebar), and they're stored in
this browser. The OpenAI key goes to OpenAI with each request; the GitHub token
goes to OpenAI at Start (see below). Screens change often, so each step links
the official docs (checked 2026-11-23).

### 1. OpenAI API key

- **API, not ChatGPT.** Keys come from the OpenAI Platform,
  [platform.openai.com](https://platform.openai.com), which is billed
  separately: a ChatGPT subscription does not pay for API usage
  ([help](https://help.openai.com/en/articles/8156019)). Voice needs the key:
  GPT-Live refused the ChatGPT login tokens tried in
  [the auth spike](https://github.com/DenesPal/live-agent-lab-web/issues/51) with 403.
  The one exception is below.
- **Have ChatGPT Pro or Business? Claim your API credit first.** These plans
  include a monthly API credit that a normal API key spends before anything
  you pay for, voice included, so within that amount the app costs nothing
  extra (but see the Free-tier note under **Add credit**)
  ([API credits for ChatGPT subscribers](https://developers.openai.com/api/docs/guides/chatgpt-api-credits)):
  - **Amount:** Pro gets $100, $200 or $500 a month (by Pro tier). Business
    gets $20 per Standard seat and $100 per Premium seat, pooled and capped at
    $500 per workspace a month. A Business workspace that pays annually gets
    the whole year's credit at once, capped at $6,000 for that year.
  - **Who qualifies:** only Pro and Business, on a paid subscription at least
    seven days old (free trials don't count). Enterprise is excluded too.
  - **Claim it:** in ChatGPT → Settings → **Billing** (Business: the
    workspace billing settings or Admin Console), find the API credits
    benefit and pick the API organization to receive it. You must own both
    the subscription and that organization, under the same email address.
  - **Use it:** any project API key in that organization (the steps below)
    draws on the credit. It covers GPT-Live, the Realtime API and the
    Responses API.
  - **Limits:** unused credit expires at the end of each billing cycle
    (monthly, or the year for annual Business plans), with no rollover. When it runs out, requests fail with HTTP 429
    `credit_balance_exhausted`, unless you have bought credits too.
- **Add credit.** Platform → Settings →
  [Billing](https://platform.openai.com/settings/organization/billing): add a
  payment method and buy prepaid credits (unless a claimed credit covers you;
  ❓ whether GPT-Live works on the Free usage tier with only claimed credit is
  untested, so a $5 purchase may still be needed).
  Once purchases total $5, the organization moves from the Free tier to
  **Build** ($100 reaches **Launch**), which raises its limits
  ([usage tiers](https://developers.openai.com/api/docs/guides/rate-limits)).
- **Create a project for this app.** Project picker at the top left →
  **Create project** (organization owners only)
  ([projects](https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform)).
- **Create a service account and its key.** Organization settings → the
  project → **Members** → **+ Service account** → enter a name → **Create**,
  then copy the key: it is shown only once. Its key belongs to the project, not
  to a person, so it keeps working if someone leaves (same help article). Keep
  the default permissions; restricted keys are untested with GPT-Live.
- **Set limits.** In the project's **Limits**: set a monthly spend limit and
  turn on **Enforce a hard limit**, since alerts alone stop nothing
  ([spend limits](https://developers.openai.com/api/docs/guides/spend-limits)).
  Under **Model usage**, allow the models named in Settings (by default
  `gpt-live-1.1` for voice, `gpt-6-luna` for reasoning and summaries). To
  confirm, `GET https://api.openai.com/v1/models` with the same key should list
  them.
- **Paste it in the app.** Settings → OpenAI → **OpenAI API key** (`sk-…`),
  then **Save**. OpenAI advises against keeping keys in a browser
  ([key safety](https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety));
  this app has no backend, so treat the key as exposed to anyone using this
  browser profile. **Clear all data** in Settings removes it.

### 2. GitHub token (optional)

Only needed if you want the colleague to read and create issues. Without it,
issue drafts for the repos listed in a project's settings are cards to copy.
The app calls GitHub's remote MCP server (`https://api.githubcopilot.com/mcp/`)
through OpenAI with your token
([GitHub MCP server](https://docs.github.com/en/copilot/how-tos/provide-context/use-mcp-in-your-ide/set-up-the-github-mcp-server)).

- **Create a fine-grained token.** GitHub → profile picture → **Settings** →
  **Developer settings** → **Personal access tokens** → **Fine-grained tokens**
  → **Generate new token**
  ([docs](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)).
  Pick an expiration, and the repositories' owner as **Resource owner**. A
  token covers one owner only, and the app holds one token, so keep a
  project's repos under the same owner.
- **Limit it.** **Repository access** → **Only select repositories**, and pick
  only the repos you'll list in the app (a test repo is a good start).
  Permissions: **Issues: Read and write**, **Contents: Read-only**; Metadata
  becomes read-only automatically; leave everything else at no access. The model
  edits issues without asking first, so this scope is the real safety limit.
- **Organization repos:** if the organization requires approval, an owner must
  approve the token; until then it only sees public data
  ([approval](https://docs.github.com/en/organizations/managing-programmatic-access-to-your-organization/managing-requests-for-personal-access-tokens-in-your-organization)).
  Fine-grained tokens don't work for outside collaborators on an organization's
  repos; the token docs above list the alternatives.
- **Paste it in the app.** Settings → GitHub → **GitHub token**
  (`github_pat_…`), then **Save**. Then, in a project's settings, list
  **GitHub repositories** as `owner/name`, one per line. The GitHub tools only
  switch on when both are set.
- **What OpenAI gets.** GitHub calls run on OpenAI's side, so when the tools
  are on, the app sends the token to OpenAI in the session setup at each
  Start (or to your API base URL, if you changed it), and OpenAI calls GitHub's
  MCP server with it. That's another reason to keep the token fine-grained and
  limited to the repos you list.

## Develop

```sh
npm install
npm run dev          # http://localhost:5173
```

## Develop in Docker

If you'd rather not install Node, run the dev server in a container. It
bind-mounts this checkout, and you can leave it running: start it once, then
`git pull` and reload the browser by hand.

```sh
env UID=$(id -u) GID=$(id -g) docker compose up --build   # http://localhost:5173, Ctrl+C to stop
```

- **What a `git pull` does.** Source changes are served from the checkout, so
  the next manual browser reload runs the new code. Nothing is pushed to an
  open page: there is no hot reload and no automatic reload, so a running
  voice session isn't cut off (DEV_HMR=false in `compose.yaml`; the browser
  console shows a failed WebSocket to the dev server on each load, which is
  expected). When `package.json` or `package-lock.json` changes, the container
  stops the dev server, runs `npm ci` and starts it again, without a
  container restart; reload the browser once the log shows the server is
  back. If `npm ci` fails (the two files out of sync), the container logs it
  and waits for the next change to either file. Dependencies the dev server
  finds only while running (a lazily imported package) can leave a page that
  was already open with a failed module request until you reload it. There is
  no in-app "new version" notice.
- **Your user and group IDs (Linux).** The container user's UID/GID must match
  yours, so the `.svelte-kit/` folder the dev server writes into the checkout
  is yours. Compose reads `UID` and `GID`, but bash doesn't export `UID` (and
  has no `GID`; zsh sets both, unexported), so Compose uses 1000 unless you
  pass them. Pick one:
  - per run: `env UID=$(id -u) GID=$(id -g) docker compose up --build` (a plain
    `UID=... docker compose` doesn't work in bash: `UID` is read-only there);
  - in your shell profile: `export UID GID=$(id -g)` (in zsh: `export UID GID`);
  - once per checkout, in the git-ignored `.env` next to `compose.yaml`:
    `printf 'UID=%s\nGID=%s\n' "$(id -u)" "$(id -g)" > .env`.

  Changing them needs `--build`. If you change the UID after a run, reset
  first: `docker compose down -v && sudo rm -rf .svelte-kit`. The container
  says so when it detects this, and when the checkout isn't writable by the
  container user. macOS and Windows don't need any of this. Docker also
  creates an empty, root-owned `node_modules/` here as a mount point;
  `rmdir node_modules` if you later want to run npm on the host. Rootless
  Docker and Podman remap user IDs, so writes into the checkout may fail there
  (Podman: add `userns_mode: keep-id`).

- The port is published on `127.0.0.1` only. Open it as `localhost`: the
  microphone works there, but not over plain http on a LAN address.
  `DEV_PORT=5174 docker compose up` picks another host port.
- `node_modules` lives in a Docker volume, not in your checkout, and also gets
  refreshed when the container starts after a dependency change.
- If the dev server doesn't notice edits (Docker Desktop with the code on a
  Windows drive, network shares), use polling:
  `CHOKIDAR_USEPOLLING=true docker compose up`.
- The `VAR=value docker compose up` form is for POSIX shells. In PowerShell
  use `$env:CHOKIDAR_USEPOLLING='true'`, or put the settings (`DEV_PORT`,
  `CHOKIDAR_USEPOLLING`, and on Linux `UID`, `GID`) in a `.env` file next to
  `compose.yaml`. Never put API keys there.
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
