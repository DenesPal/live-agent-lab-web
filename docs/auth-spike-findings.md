# Auth spike findings: ChatGPT subscription vs. API key (#51)

**Question:** can the app create GPT-Live sessions with a ChatGPT
subscription login instead of a paid OpenAI API key?

**Answer: not for voice, yes for text.** Every ChatGPT login tested got as
far as a valid token, and `POST /v1/live/sessions` refused all of them: `403
Voice session access denied.` for the Codex-client tokens (02–04), `401
rejected_by_access_enforcement` for OpenAI's official plan-usage route (06).
The Realtime API doesn't help either: on the plan token it opens a session
and then fails every response with `server_error` (07), while the same
script with an API key holds a spoken conversation. Keep the API key for
voice. That official route does serve **text** on the ChatGPT plan:
`/v1/models` and `/v1/responses` worked with its token (that the call
counted against the plan is per OpenAI's docs; usage wasn't checked).

Run on 2026-11-23 from the owner's machine in Docker, with the scripts
described under [The scripts](#the-scripts): 01–05 between 13:17 and 13:20
UTC (05 only records a skip), 06 at 14:15 UTC, 07 at 16:56 UTC (plan token)
and 17:06 UTC (API key, as the control). The ChatGPT account was on the
**Plus** plan. Personal data (email, account, user and organization IDs,
tokens, request IDs) is left out of this page on purpose.

## Results per method

| #   | Method                                                     | Login                 | GPT-Live session                     | Realtime API session                  |
| --- | ---------------------------------------------------------- | --------------------- | ------------------------------------ | ------------------------------------- |
| 01  | API key (service-account key), control                     | n/a                   | ✅ 201, answer SDP                   | ✅ 201; spoken replies in 07          |
| 02  | Codex CLI login, reused (`codex login --device-auth`)      | ✅                    | ❌ 403 `Voice session access denied.` | ⚠️ 201, answer SDP (see below)        |
| 03  | Browser "Sign in with ChatGPT" (OAuth + PKCE, Codex client) | ✅                    | ❌ 403, same error                    | ⚠️ 201, answer SDP                    |
| 04  | Device code (Codex client)                                 | ✅                    | ❌ 403, same error                    | ⚠️ 201, answer SDP                    |
| 05  | Sign in with ChatGPT, partner client ID                    | ⏭ partners only       | n/a                                  | n/a                                   |
| 06  | Sign in with ChatGPT, plan usage for open-source apps      | ✅ plan scope granted | ❌ 401 `rejected_by_access_enforcement` | ❌ session opens, replies fail (07)    |

For 02–04, GPT-Live was tried with `gpt-live-1.1` and `gpt-live-1-codex`;
both got the same 403. The 403 (not 401) means the token is recognised and
the account is simply not allowed to open voice sessions this way. For 06,
`gpt-live-1.1` got 401 with code `no_matching_rule`, which suggests no
access rule matches plan tokens (only `gpt-live-1.1` was tried there).

### What else the ChatGPT tokens showed

The three ChatGPT logins (02, 03, 04) behave identically. They are the same
Codex OAuth client, so they yield the same kind of token:

- Scopes `openid profile email offline_access`, audience
  `https://api.openai.com/v1`, access token valid for 10 days, with a
  refresh token. The token carries the plan type (`plus`).
- `GET /v1/models`: **403**, `Missing scopes: api.model.read`. The token is
  not a general API credential.
- `GET chatgpt.com/backend-api/codex/models`: **200**. This is the Codex
  backend that the subscription does pay for. The script cut the list off
  at 500 KB (a bug), so only its first entry was recorded, a coding model
  (`gpt-6.2-sol`). Whether it lists anything for voice wasn't captured.
- The text control call to the Codex backend failed with 400
  `model_not_found`: because of the same bug, the script fell back to
  `gpt-5.5`, which the subscription no longer offers. Both bugs are fixed in
  the same PR but weren't re-run against the real server. They say nothing
  about auth: the 200 on the model list already shows the backend accepts
  the token.
- Token exchange of the id_token for a Platform API key (what older Codex
  builds did): **401** `Invalid ID token: missing organization_id`. That
  path is gone, or needs an API organization picked at login, which the
  Codex flow no longer does.

### The Realtime API: opens a session, won't answer (07)

With each ChatGPT token, including 06's plan token,
`POST /v1/realtime/client_secrets` (model `gpt-realtime`) minted an
ephemeral key, and `POST /v1/realtime/calls` with that key answered the SDP
offer with 201. That contradicted the community reports read beforehand
(HTTP 500 or rejected keys), so 07 held a real conversation over the
Realtime WebSocket to see whether audio actually flows.

**07 on the plan token** (06's sign-in, both with a minted client secret
and with the token itself): the WebSocket opened, `session.created` came
back for `gpt-realtime`, and `session.update` (audio out, no turn detection)
was accepted. The first turn, a typed message asking for a spoken answer,
got `response.created` and then `response.done` with status `failed`,
`server_error` ("The server had an error while processing your request"),
zero tokens used and no audio. The server then closed the socket normally,
so the spoken turn (a 5-second recording) never ran.

**07 with an API key** (the control, same script, same recording): both
turns passed over both connection types, with spoken answers of 4–5 s,
transcripts, and usage of about 150–350 tokens per turn.

So the request is fine and the plan token is what the backend won't serve.
The failure comes after the session is accepted, as a server error rather
than a 401 or 403, which fits the community reports of HTTP 500s: the
gateway lets the token in, the model backend refuses it. With zero tokens
used, nothing should have been billed. The Codex-client tokens (02–04)
weren't run through 07; they would also mean impersonating Codex (see the
[terms section](#terms-of-service)), so they're not worth pursuing either.

### Sign in with ChatGPT for third-party apps (05 and 06)

"Sign in with ChatGPT" has two routes, and the first run only covered one:

- **Partner client ID (05).** The request page says: "Sign in with ChatGPT
  is currently offered to a select group of commercial partners." Not
  available to this project.
- **ChatGPT plan usage for open-source and locally hosted apps (06).** No
  approval needed: on first sign-in the app sends `client_id`
  `dynamic_agent_client` and gets its own client ID back, with a stable
  `ext_agent_host_id` per host. It asks for the scope
  `chatgpt.tokens.use.direct` ("use your ChatGPT plan"). The redirect must
  be `http://127.0.0.1:<port>/auth/callback`. The token is used on the
  public `https://api.openai.com/v1` (`/models`, `/responses` with
  `store: false`, `stream: true`). Function tools are supported. Hosted MCP,
  file search, Code Interpreter and audio input aren't, and realtime or
  GPT-Live isn't mentioned. Hosted websites need OpenAI's interest form
  instead. ([OpenAI docs](https://developers.openai.com/siwc/token-sharing-open-source),
  read 2026-11-23; details partly from a summary, so 06 is the check.)

  Which client open-source coding agents use for their ChatGPT sign-in
  hasn't been checked.

**06 results.** First sign-in with `dynamic_agent_client` worked on the
Plus account: the redirect carried an issued client ID, the token exchange
returned an access token (1 hour), an id_token and a refresh token, and the
granted scopes were `openid profile email offline_access resource.invoke
chatgpt.tokens.use.direct`. The id_token nonce matched. Unlike the Codex
tokens, the access token carries no plan type or account ID in readable
claims. With it:

- `GET /v1/models`: **200**, ten models (the `gpt-5.6-*` and `gpt-6*`
  families), none of them voice, realtime or audio judging by name.
- `POST /v1/responses` (`stream: true`, `store: false`, first listed model):
  **200**, streamed "OK" through `response.completed`.
- `POST /v1/live/sessions` (`gpt-live-1.1`): **401**
  `rejected_by_access_enforcement` / `no_matching_rule`.
- Realtime: client secret 200, then the call 201 with an answer SDP (offer
  generated by aiortc), but 07 then found that no response succeeds; see
  the Realtime section above.

## Recommendation

1. **Keep the API key** for voice. The design in
   [architecture.md](architecture.md) stays as it is (it now links here), as
   does its advice: a separate OpenAI project with a spend cap.
2. **Ways to pay less, all with a normal key:**
   - "API credits for ChatGPT subscribers": **Pro** and **Business** plans
     come with monthly API credits that cover GPT-Live and Realtime (Pro
     $100–$500 a month; Business $20 or $100 per seat, capped at $500 per
     workspace; read 2026-11-23). **Plus, Go and Free aren't eligible**, so
     this only helps after an upgrade, and only if the credits outweigh the
     price difference. The credits don't apply on their own: claim the
     benefit, link it to an API organization, and use a project API key from
     that organization. The app needs no change for this.
   - The key also lists cheaper realtime models (`gpt-realtime-2.1-mini`,
     `gpt-realtime-mini`), but GPT-Live has no mini variant. Moving to them
     would mean leaving GPT-Live's delegation, which is a redesign, not a
     setting.
3. **Don't build on Codex tokens or the `chatgpt.com/backend-api` routes.**
   They are undocumented, have no SLA, and using them from this app means
   impersonating another client.
4. **Text on the plan is possible, through the documented route in 06.**
   It could carry the reasoning calls (the stop hook and summaries), not
   voice. Whether and how that fits this browser-only app is assessed in
   [architecture.md](architecture.md) under "Hybrid auth" (#62).

## The scripts

The spike was a folder of throwaway Python scripts, not app code. They were
removed from the repo in #90; the last version is in commit
[`cb0d562`](https://github.com/DenesPal/live-agent-lab-web/tree/cb0d5629c506cc997858ee0ce07bbc4a6ef2ea69/auth-spike)
(the squash merge of PR #61). Each script got one credential by its own
sign-in, then ran the same checks and printed PASS / WARN / FAIL with HTTP
status codes and redacted error bodies. The sign-ins were done by hand.

| Script                         | What it did                                                                                                                                                                                                                                                                                       |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `01_api_key.py`                | The control: a normal Platform API key from `$OPENAI_API_KEY` or a hidden prompt. If 01 fails, the payloads or the network are wrong and the other results mean nothing.                                                                                                                         |
| `02_codex_cli_login.py`        | Reused the login the official Codex CLI already made (`~/.codex/auth.json`, read only, never refreshed). The least intrusive ChatGPT test, since Codex itself signs in. Also took a token file saved by 03 or 04 (`--auth-file`).                                                                   |
| `03_chatgpt_browser_oauth.py`  | Browser "Sign in with ChatGPT" the way Codex CLI does it: OAuth authorization code with PKCE against `auth.openai.com`, Codex's public client ID, callback on `localhost:1455`. Identifies as Codex.                                                                                              |
| `04_chatgpt_device_code.py`    | The same sign-in by device code, as `codex login --device-auth` does it (needs device code login switched on in ChatGPT → Settings → Security). Identifies as Codex.                                                                                                                              |
| `05_siwc_registered_client.py` | Stub for Sign in with ChatGPT with the app's own registered client ID. Only recorded SKIP, because OpenAI gives those client IDs to select partners only.                                                                                                                                         |
| `06_siwc_open_source_plan.py`  | OpenAI's documented "ChatGPT plan usage" route for open-source and local apps: dynamic client registration (`dynamic_agent_client`), scope `chatgpt.tokens.use.direct`, redirect to `127.0.0.1`. Ran the checks against the public API with the plan token.                                     |
| `07_realtime_conversation.py`  | A real Realtime conversation over the WebSocket (`wss://api.openai.com/v1/realtime`): a typed turn and a spoken turn from a recorded `input.wav`, both answered in speech and saved as WAVs. Ran with a minted client secret and with the token itself. Plan token (06's sign-in) by default, `--credential api-key` for the control. |

Shared modules: `common.py` (the checks, redaction, the redacted report in
`results/`), `oauth_flows.py` (the browser PKCE and device-code flows,
used by 03 and 04 with the Codex client, and through `siwc.py` by 06 and 07)
and `siwc.py` (the 06 sign-in, reused by 07). 01–06 used only the Python
standard library; 07 needed `websockets`. `aiortc` was optional, for a real
WebRTC offer instead of a generated one.

### What the checks did

01–06 ran every credential through the same list, in this order (07 holds
a conversation instead, see above):

1. **Token claims**: the JWT decoded locally (issuer, audience, scopes,
   expiry, plan type, masked account ID).
2. **Public model list**: `GET https://api.openai.com/v1/models`.
3. **ChatGPT backend model list** (Codex-client tokens only):
   `GET https://chatgpt.com/backend-api/codex/models`.
4. **Text control**: one tiny "Say OK" request, to
   `chatgpt.com/backend-api/codex/responses` for 02–04 and to the public
   `POST /v1/responses` for 06. A FAIL on the voice checks then couldn't be
   blamed on a broken login.
5. **Realtime**: `POST /v1/realtime/client_secrets`, then a WebRTC call at
   `POST /v1/realtime/calls` with the minted key, because minting alone was
   reported to pass for tokens that then fail.
6. **GPT-Live session**: `POST /v1/live/sessions` with the payload from
   [gpt-live-protocol.md](gpt-live-protocol.md). The session was never
   connected and timed out by itself.
7. For the Codex-client logins (02–04): **token exchange** of the id_token
   for a Platform API key (what older Codex builds did), and the same checks
   again with any key it returns. Such a key bills the linked API
   organization, not the subscription.

Reading a result: 2xx with a session ID, answer SDP or `response.completed`
was PASS, and a 2xx without that a WARN; 400/422 meant auth passed and the
payload didn't; 401 token rejected; 403 authenticated but not allowed; 404
endpoint or model unknown for this credential; 429 rate limit or no credit;
500 is where community reports saw ChatGPT tokens end on realtime routes.

### Safety

Tokens were masked to a short prefix and suffix everywhere, including HTTP
error bodies; identifiers (account ID, email) showed no characters at all.
Request IDs, CF-Ray and organization headers weren't recorded. No token was
written to disk unless `--save PATH` named a file outside the repo. Each run
wrote a redacted report to `results/`, and `results/`, `*.wav`,
`*auth*.json` and `*token*.json` were git-ignored. 06 and 07 keep the host
ID and the client ID OpenAI issues (not secrets, but personal) in
`~/.codex/gpt-live-auth-spike/siwc-host.json` (override with
`SPIKE_SIWC_STATE`): inside the Docker volume, or the host's `~/.codex`
without Docker. `codex logout` doesn't remove it; delete the file or the
volume when done. Both IDs appear in the sign-in URL 06 prints, so don't
paste that URL anywhere.

### Not tested

- An actually connected GPT-Live or Realtime session with media over WebRTC
  (07 used the WebSocket).
- The stdlib (non-aiortc) SDP offer against the real server.
- `--probe-backend` and `--extra-live-url` (see below).
- **An open lead:** OpenAI's gateway docs say "Voice sessions use a separate
  route", and an unofficial project (codex-voice) claims subscription voice
  by requesting `gpt-live-1-codex`, so Codex's own voice mode may use a
  ChatGPT-backend route that isn't documented. It wasn't looked for. A way
  to find it: run Codex with `RUST_LOG=debug codex`, start a voice session,
  look in `~/.codex/log/` for the realtime URL, and re-run 02 with
  `--extra-live-url <that URL>` (only HTTP POST routes; a `wss://` one would
  need a new script). Building on it would mean impersonating Codex, see
  [Terms of service](#terms-of-service).

## Reproducing the spike

Restore the scripts from history into the working tree, from the repo root
(in a shallow clone, first
`git fetch origin cb0d5629c506cc997858ee0ce07bbc4a6ef2ea69`). `/auth-spike/`
is git-ignored, so the copy stays out of commits:

```sh
git archive cb0d5629c506cc997858ee0ce07bbc4a6ef2ea69 auth-spike | tar -x
```

Then, from the repo folder, in Docker (Python 3.12, Codex CLI 0.171.0,
`certifi` and `websockets`; nothing installed on the host):

```sh
docker build -t gpt-live-auth-spike auth-spike
# add --build-arg WITH_AIORTC=1 for a real WebRTC offer (slower build)

docker run --rm -it \
  -p 127.0.0.1:1455:1455 \
  -v "$PWD/auth-spike:/work/auth-spike" \
  -v gpt-live-auth-spike-codex:/root/.codex \
  -e OPENAI_API_KEY \
  gpt-live-auth-spike
```

Port 1455 forwards the browser callback of 03, 06 and 07 into the
container; close any `codex login` running on the host first, since it uses
that port too.
The named volume keeps the Codex login and any saved token file out of the
repo; delete it afterwards with `docker volume rm gpt-live-auth-spike-codex`.
Inside the container:

```sh
python3 01_api_key.py                  # control
codex login --device-auth              # plain `codex login` probably can't be reached through the port
python3 02_codex_cli_login.py
python3 03_chatgpt_browser_oauth.py    # open the printed URL in your browser
python3 04_chatgpt_device_code.py      # open the printed page, type the code
python3 06_siwc_open_source_plan.py    # keep "Use your ChatGPT plan" on
python3 07_realtime_conversation.py    # add --credential api-key for the control
codex logout
```

Notes:

- The restored `auth-spike/README.md` has the full notes on every flag,
  Windows PowerShell quoting and troubleshooting.
- Every script takes `--help`. Useful options for 01–06: `--no-session`
  skips the session-creating checks (each GPT-Live session on an API key
  bills about 15 s up front), `--live-model` and `--realtime-model` pick
  models, `--sdp-file` uses a real SDP offer if the generated one gets a
  400, `--responses-model` picks the text-check model. 03 and 04 take
  `--save /root/.codex/spike-tokens.json` to keep their tokens, so
  `02_codex_cli_login.py --auth-file /root/.codex/spike-tokens.json` can
  re-run the checks without signing in again.
- 07 has its own options: `--credential plan|api-key`,
  `--auth both|client-secret|direct`, `--model` (default `gpt-realtime`),
  `--voice`, `--prompt`, `--input <wav>` and `--timeout`. With
  `--credential api-key` it reads only `$OPENAI_API_KEY` (no prompt, unlike
  01), so set it in the host shell before `docker run`, or inside the
  container with `read -rs OPENAI_API_KEY && export OPENAI_API_KEY`.
- If the browser redirect of 03 fails, paste the browser's final URL into
  the terminal as the script asks. On Linux, files in `results/` end up
  owned by root.
- For 07's spoken turn, record about five seconds on the host before
  starting the container, for example
  `ffmpeg -f avfoundation -i ":0" -t 6 -ac 1 -ar 24000 -c:a pcm_s16le auth-spike/input.wav`
  on macOS (`-f pulse -i default` on Linux).
- Without Docker: Python 3.9+, `pip install websockets` for 07, and the
  Codex CLI for 02.
- The app's access granted in 06 can be removed at
  https://chatgpt.com/settings/usage.

### Terms of service

06's sign-in and its `/models` and `/responses` calls follow OpenAI's
documented plan-usage route. Its Realtime and GPT-Live checks, and all of
07, go beyond what those docs cover, which was the point of the test. 03
and 04 sign in as Codex (its public client ID and `originator:
codex_cli_rs`), as community tools such as openai-oauth do; acceptable for
a one-off test on one's own account, not a sanctioned use, and never
something to ship. The scripts also had an opt-in `--probe-backend` that
posted to guessed `chatgpt.com/backend-api` URLs; it wasn't run.

## Sources

The owner checked the SIWC partner restriction at
https://developers.openai.com/siwc/request-client-id. The research behind
the spike, read 2026-11-23:

OpenAI:

- Codex authentication: https://developers.openai.com/codex/auth (redirects to https://learn.chatgpt.com/docs/auth)
- API credits for ChatGPT subscribers: https://developers.openai.com/api/docs/guides/chatgpt-api-credits
- Sign in with ChatGPT, plan usage for open-source apps: https://developers.openai.com/siwc/token-sharing-open-source
- Sign in with ChatGPT, Codex app-server (plan-authorized tokens, `/v1/responses`): https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server
- Request a SIWC client ID: https://developers.openai.com/siwc/request-client-id
- Connect to a gateway ("Voice sessions use a separate route"): https://learn.chatgpt.com/docs/enterprise/sign-in-with-chatgpt-through-a-gateway
- ChatGPT / Codex voice (desktop app, plans): https://learn.chatgpt.com/codex/features/voice
- Codex device auth PR #3531 (mirror): https://forge.lthn.ai/core/core-agent-ide/commit/079303091fc5e50c14180ff8922d95ac12a18e4e

Third-party (unofficial, treat with care):

- Codex CLI auth flows (client ID, port 1455, device code toggle): https://codex.danielvaughan.com/2026/04/01/codex-cli-authentication-flows-credential-management/
- Codex subscription API (chatgpt.com/backend-api/codex, limits, policy warnings): https://codex.danielvaughan.com/2026/04/24/codex-subscription-api-programmatic-access-gpt-5-5-chatgpt-plan/
- Codex realtime voice sessions: https://codex.danielvaughan.com/2026/03/31/codex-cli-realtime-sessions-voice-transcription/
- Device code security notes: https://lucaberton.com/blog/codex-device-code-auth-chatgpt-security-2026/
- Remote OAuth callback (scopes seen in callback): https://michaelbommarito.com/wiki/tools/openai-cli-remote-oauth/
- Device code endpoints and refresh grant (Rust): https://docs.rs/shunt-proxy/latest/src/shunt/oauth.rs.html
- Codex OAuth reimplementation: https://docs.rs/codex-oauth/0.1.1/src/codex_oauth/lib.rs.html
- Realtime with ChatGPT OAuth, failed attempts: https://github.com/laiso/whistt/issues/1
- ChatGPT OAuth realtime deprecated 2026-06-03: https://github.com/kirklandsig/AIReceptionist/blob/main/documentation/chatgpt-oauth-setup.md
- Unofficial subscription voice server (`gpt-live-1-codex`): https://github.com/dmmeteo/codex-voice/blob/main/docs/api.md
- openai-oauth (text and images only, legal notes): https://github.com/EvanZhouDev/openai-oauth/
- codex-as-api: https://pypi.org/project/codex-as-api/
