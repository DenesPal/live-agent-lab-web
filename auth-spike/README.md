# Auth spike: can a ChatGPT subscription reach GPT-Live? (issue #51)

Throwaway scripts, not app code. Each script signs in one way, then runs the
same checks and prints PASS / FAIL with HTTP status codes and (redacted)
error bodies. You do the sign-in by hand; the scripts do the rest.

The question: can we create a GPT-Live (or Realtime) session with a ChatGPT
Plus/Pro login instead of a paid API key?

**Results (2026-11-23):** GPT-Live refused every ChatGPT login (403 for
the Codex-client tokens, 401 for the official plan route in 06). On the
plan route the Realtime API opens a session but fails every response with
`server_error` (07; the same run with an API key talks fine). The official
plan route does serve text through `/v1/responses`. See
[docs/auth-spike-findings.md](../docs/auth-spike-findings.md).

## What the research says before running anything

Read on 2026-11-23. Sources are at the bottom.

- **Officially, no.** OpenAI's Codex docs say to keep using Platform API keys
  for general API calls. The Sign in with ChatGPT (SIWC) docs for third-party
  apps only promise `/v1/responses` for plan-authorized tokens.
- **Community tests say the public realtime endpoints reject ChatGPT tokens.**
  `api.openai.com/v1/responses` with a Codex OAuth token returned
  `401 missing scope: api.responses.write`. Realtime WebSocket attempts ended
  in HTTP 500 or `invalid_model`. `/v1/realtime/client_secrets` returned 200,
  but the minted key then failed on connect. One project marked its
  ChatGPT-OAuth realtime mode "deprecated as of 2026-06-03" because the GA
  Realtime API "does not accept ChatGPT/Codex OAuth tokens". That
  investigation also quotes the Codex source: "realtime conversation
  requires API key auth".
- **But Codex's own voice mode is tied to the ChatGPT plan.** A third-party
  write-up says Codex realtime voice needs a paid ChatGPT plan and has its own
  usage limits. An unofficial project (codex-voice) claims subscription voice
  by requesting `gpt-live-1-codex`. OpenAI's gateway docs say "Voice sessions
  use a separate route". So there may be a ChatGPT-backend voice route, but
  it isn't documented. The `--extra-live-url` option lets you test it if you
  find it (see "Finding the Codex voice route").
- **The text path works.** `chatgpt.com/backend-api/codex/responses` accepts
  the ChatGPT token (that's how Codex and tools like openai-oauth work). The
  scripts run it as a control, so a FAIL on the live checks can't be blamed
  on a broken login.
- **The legitimate money-saver is API credits, not OAuth.** "API credits for
  ChatGPT subscribers" gives **Pro** ($100–$500/month) and **Business**
  ($20 or $100 per seat, capped at $500 per workspace) subscribers monthly API
  credits that cover GPT-Live and the Realtime API. The credits don't apply
  on their own: claim the benefit and link it to an API organization first,
  and use a project API key from that organization. You still use a normal
  key, so `01_api_key.py` is the test, and the app needs no change. Plus, Go
  and Free plans are not eligible.

So expect: 01 passes, 02–04 pass the login and the text control, then fail
on GPT-Live. If any 02–06 GPT-Live check passes, that's the finding.

## Running in Docker (recommended)

Nothing gets installed on your machine. The image has Python 3.12, the Codex
CLI and `certifi`. Run these from the repo folder (the one that contains
`auth-spike/`).

Build once:

```sh
docker build -t gpt-live-auth-spike auth-spike
# with aiortc for a real WebRTC offer (slower build):
# docker build --build-arg WITH_AIORTC=1 -t gpt-live-auth-spike auth-spike
```

Open a shell:

```sh
docker run --rm -it \
  -p 127.0.0.1:1455:1455 \
  -v "$PWD/auth-spike:/work/auth-spike" \
  -v gpt-live-auth-spike-codex:/root/.codex \
  -e OPENAI_API_KEY \
  gpt-live-auth-spike
```

What each flag is for:

- `-p 127.0.0.1:1455:1455`: the browser login in 03 (and 06) redirects your
  normal browser to `http://localhost:1455/auth/callback`. This forwards it
  into the container, reachable from your machine only. The image sets
  `SPIKE_BIND_HOST=0.0.0.0` so the callback server can receive it.
- `-v "$PWD/auth-spike:/work/auth-spike"`: the scripts, and `results/` comes
  back to your folder (git-ignored). On Linux those files are owned by root.
- `-v gpt-live-auth-spike-codex:/root/.codex`: a Docker volume for the Codex
  login and any `--save` token file. Tokens stay in that volume, never in
  your folder or the repo. `--rm` removes the container but keeps the volume,
  so you don't have to log in again. Delete it when done:
  `docker volume rm gpt-live-auth-spike-codex`.
- `-e OPENAI_API_KEY`: passes your key through if it's set in your shell.
  Leave the line out and 01 asks for it at a hidden prompt.

Then, inside the container shell:

```sh
python3 01_api_key.py                  # control
codex login --device-auth              # Codex signs in; open the page it prints on your machine
python3 02_codex_cli_login.py
python3 03_chatgpt_browser_oauth.py    # open the printed URL in your normal browser
python3 04_chatgpt_device_code.py      # open the printed page, type the code
python3 06_siwc_open_source_plan.py    # OpenAI's plan route for open-source apps
python3 07_realtime_conversation.py    # does Realtime really talk on the plan token? (see below)
codex logout                           # when you're done with 02
```

Notes:

- Use `codex login --device-auth` in the container, not plain `codex login`.
  Plain `codex login` probably listens on the container's own loopback, so
  the published port can't reach it.
- No browser opens from inside the container. 03 prints the URL; copy it into
  your browser. If the redirect fails, paste the browser's final URL into
  the terminal as 03 suggests.
- Close any `codex login` running on your machine first: it uses port 1455 too.
- To keep 03/04 tokens for re-runs: `--save /root/.codex/spike-tokens.json`,
  then `python3 02_codex_cli_login.py --auth-file /root/.codex/spike-tokens.json`.
- Windows PowerShell: replace `"$PWD/auth-spike"` with `"${PWD}\auth-spike"`
  and the trailing `\` with a backtick.

Without building (no Codex CLI, so no 02):

```sh
docker run --rm -it -p 127.0.0.1:1455:1455 -e SPIKE_BIND_HOST=0.0.0.0 \
  -v "$PWD/auth-spike:/work/auth-spike" -w /work/auth-spike \
  python:3.12-slim bash
```

## Setup without Docker

- Python 3.9 or newer. 01–06 use the standard library only; 07 needs
  `pip install websockets`.
- Optional: `pip install aiortc certifi` (see `requirements.txt`). With
  aiortc, the live checks send a real WebRTC offer instead of a generated one.
- On macOS with a python.org Python, run "Install Certificates.command" once
  if HTTPS fails with a certificate error, or install `certifi`.
- For 02: the Codex CLI (`npm i -g @openai/codex` or `brew install codex`).
- For 04: switch on device code login in ChatGPT → Settings → Security.

```sh
cd auth-spike
python3 01_api_key.py --help     # every script takes the same check options
```

## Run order

| #   | Script                         | Sign-in                                                             | You do                                                                     |
| --- | ------------------------------ | ------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 1   | `01_api_key.py`                | Platform API key (control)                                          | `export OPENAI_API_KEY=…` or paste at the hidden prompt                    |
| 2   | `02_codex_cli_login.py`        | Reuses the official Codex CLI login                                 | `codex login` (or `codex login --device-auth`) first                       |
| 3   | `03_chatgpt_browser_oauth.py`  | Browser "Sign in with ChatGPT", OAuth + PKCE, Codex client          | sign in in the browser tab it opens                                        |
| 4   | `04_chatgpt_device_code.py`    | Device code, Codex client                                           | open the page it prints, type the code                                     |
| 5   | `05_siwc_registered_client.py` | SIWC with your own client ID                                        | stub, records SKIP: OpenAI offers these client IDs only to select partners |
| 6   | `06_siwc_open_source_plan.py`  | SIWC "ChatGPT plan usage" for open-source apps (own dynamic client) | sign in in the browser, keep "Use your ChatGPT plan" on                    |
| 7   | `07_realtime_conversation.py`  | Same sign-in as 06 (or `--credential api-key`)                      | optional: record `input.wav` first; listen to the saved replies            |

Start with 01. If it fails with a network error or a 400 about the request,
the payloads or network are wrong, and the later live checks would fail the
same way. If it fails only on billing or credit (for example 429
`insufficient_quota`), the organization is out of credit or has hit an
organization or project spending limit (check the error message and the
limits page before adding credit); the ChatGPT logins use other credentials, so 02–06 still tell you something. Then 02, the safest ChatGPT test, since the official
client does the login. Run 03 and 04 only if you want to see the raw flows
(for example, which scopes the token gets). 03 and 04 duplicate 02's result
when everything behaves. 06 shows what OpenAI's sanctioned plan route for
open-source apps allows, with its own client. Whether this browser-only app
could use that route is a separate question (it needs a 127.0.0.1 callback).
06 saves a host ID and the client ID OpenAI issues (not tokens) in
`~/.codex/gpt-live-auth-spike/siwc-host.json`, inside the Docker volume.
Both show up in the sign-in URL it prints, so don't paste that URL
anywhere. If the text check picks a model that isn't a text model, pass
`--responses-model`. You can remove the app's access at
https://chatgpt.com/settings/usage.

### 07: a real Realtime conversation

06 only showed that Realtime answers an SDP offer for the plan token. 07
holds a short conversation over the Realtime WebSocket
(`wss://api.openai.com/v1/realtime`), no microphone in the container
needed:

1. **Typed turn:** a text message, answered in speech.
2. **Spoken turn:** if `auth-spike/input.wav` (or `auth-spike/results/input.wav`)
   exists, or `--input <file>` names one, it is streamed as your
   voice (`input_audio_buffer.append` and `commit`) and answered in speech.

It does this twice: with a client secret minted from the token (what a
browser would use) and with the token itself (`--auth client-secret` or
`--auth direct` for one only). Each answer is saved as
`results/07_realtime-…-<auth>-<turn>.wav` for you to listen to, with its
transcript, usage and rate limits in the report. The report also lists the
handshake's response header names, and says whether an `openai-organization`
header came back (a hint that an API organization is billed) without
recording its value. Each reply bills a few seconds of audio on whatever
the credential is tied to.

Record the spoken turn on your machine (the container has no microphone)
before starting the container. Say a short question, about five seconds:

```sh
# macOS
ffmpeg -f avfoundation -i ":0" -t 6 -ac 1 -ar 24000 -c:a pcm_s16le auth-spike/input.wav
# Linux (PulseAudio or PipeWire)
ffmpeg -f pulse -i default -t 6 -ac 1 -ar 24000 -c:a pcm_s16le auth-spike/input.wav
# Windows: list devices with `ffmpeg -list_devices true -f dshow -i dummy`, then
ffmpeg -f dshow -i audio="<your microphone>" -t 6 -ac 1 -ar 24000 -c:a pcm_s16le auth-spike/input.wav
```

Any 16-bit WAV works; other rates and stereo are converted. WAV files
and `results/` are git-ignored, so the recording is never committed. For a comparison with a normal key, run
`python3 07_realtime_conversation.py --credential api-key` with
`OPENAI_API_KEY` set. 07 needs the `websockets` package, which the image
has; rebuild the image if you built it before 07 existed.

Useful options (01–06):

- `--no-session`: skip the checks that create sessions. With an API key, each
  created GPT-Live session bills about 15 s up front. That charge is offset
  against the session's duration only once it runs, and these probes never
  start one.
- `--live-model NAME` (repeatable): GPT-Live models to try. Default
  `gpt-live-1.1`, plus `gpt-live-1-codex` for ChatGPT tokens.
- `--realtime-model NAME`: default `gpt-realtime`.
- `--sdp-file offer.sdp`: use a real SDP offer, e.g. one copied from the app
  in the browser (`pc.localDescription.sdp`), if the server rejects the
  generated one with a 400.
- `--extra-live-url URL` (repeatable): also POST the GPT-Live payload there.
  Only `https://` URLs (or `http://` to localhost) are used; requests never
  follow redirects, so a token can't be forwarded to another host.
- `--probe-backend`: also POST to two _guessed_ chatgpt.com URLs. Off by
  default; see the terms section.
- `--save PATH` (03, 04): keep the tokens in a 0600 file outside the repo,
  so `02_codex_cli_login.py --auth-file PATH` can re-run the checks without
  logging in again.

## What the checks do

Every credential gets the same list, in this order:

1. **Token claims**: decodes the JWT locally (no verification) and shows
   issuer, audience, scopes, expiry, plan type and masked account ID.
2. **Public model list**: `GET https://api.openai.com/v1/models`. Lists the
   live/realtime/audio models and whether the requested live model is there.
3. **ChatGPT backend model list** (Codex-client tokens, 02–04, only):
   `GET https://chatgpt.com/backend-api/codex/models`.
4. **Text control**: one tiny "Say OK" request. For 02–04 it goes to
   `POST https://chatgpt.com/backend-api/codex/responses`; for 06 to the
   public `POST https://api.openai.com/v1/responses` that OpenAI documents
   for plan tokens. It uses a sliver of your plan quota. `--skip-responses`
   turns it off.
5. **Realtime client secret**: `POST /v1/realtime/client_secrets`. If one is
   minted, it then opens a WebRTC call with it at `POST /v1/realtime/calls`,
   because minting alone has been seen to pass with tokens that then fail.
6. **GPT-Live session**: `POST /v1/live/sessions` with the payload from
   `docs/gpt-live-protocol.md` (`session.model`, `session.instructions`,
   `transport: {type: webrtc, sdp}`). The session is never connected and
   times out by itself.
7. For ChatGPT logins, after the checks: **token exchange** of the id_token
   for a Platform API key (what older Codex builds did), and the same checks
   again with that key if one comes back. Such a key bills the linked API
   organization, not the subscription.

How to read a result:

- `PASS`: the call returned 2xx and the response confirms it: a session id
  or answer SDP for sessions, a `response.completed` event for the text
  check. A 2xx without that is a `WARN`.
- `WARN` with 400/422: the request got past authentication into validation,
  so auth is probably fine and the payload or SDP isn't. Try `--sdp-file`.
- `FAIL` 401: token rejected. 403: authenticated but not allowed (scope,
  plan). 404: endpoint or model unknown for this credential. 429: rate limit
  or no credit (`insufficient_quota`, `credit_balance_exhausted`). 500:
  community reports show ChatGPT tokens on realtime endpoints ending here.

At the end, a summary table prints and a **redacted** JSON copy goes to
`results/` (git-ignored). Paste those files back to Claude for the write-up.

## Finding the Codex voice route (optional)

If Codex voice works on your plan, Codex knows a route the docs don't show.
Two ways to look, both on your machine (untested suggestions):

- Run Codex with debug logging (`RUST_LOG=debug codex`, then start a voice
  session) and look in the log under `~/.codex/log/` for the URL it opens for
  realtime. Then re-run 02 with `--extra-live-url <that URL>`. If it's a
  WebSocket (`wss://`) rather than an HTTP POST, the checks here can't use it;
  note the URL and tell Claude.
- Or note what the ChatGPT desktop app's voice does; it has no API, so there's
  no script for it.

## Safety

- Tokens are never printed in full. Tokens, codes and verifiers are masked
  to a short prefix and suffix; identifiers such as the ChatGPT account ID
  and the email show no characters at all. This applies everywhere,
  including inside HTTP error bodies and the `results/` files. Request IDs,
  CF-Ray and organization headers are not recorded, and a created session's
  ID isn't either.
- No tokens are written to disk unless you pass `--save PATH`, and the
  scripts refuse a path inside the repo. Each run does write a redacted
  report to `results/`. `.gitignore` blocks `*auth*.json`, `*token*.json`
  and `results/`.
- 02 only reads `~/.codex/auth.json`. It never refreshes or rewrites it, so it
  can't break your Codex login.
- 03 and 04 create a separate login session from Codex's, with its own
  refresh token. Nothing else uses it unless you `--save` it.

## Terms of service: read before running 03, 04 or `--probe-backend`

- **06's sign-in and its `/models` and `/responses` calls follow OpenAI's
  documented plan-usage route** for open-source and local apps, with its own
  registered client. Its Realtime and GPT-Live checks, and all of 07, go
  beyond what those docs cover, which is the point of the test.
- **02 is the cleanest Codex-based test.** The official Codex client signs in and
  this only reuses its token on your own machine for a handful of calls.
- **03 and 04 sign in as Codex** (Codex's public client ID
  `app_EMoamEEZ73f0CkXaXp7hrann`, `originator: codex_cli_rs`). That's what
  community tools like openai-oauth and codex-as-api do, and they all say the
  project is "unofficial" and you're responsible for complying with OpenAI's
  terms. For a one-off personal test on your own account the risk looks
  small, but it is not a sanctioned use. Set `SPIKE_ORIGINATOR` to something
  else if you'd rather not claim to be Codex (some checks may then fail for
  that reason alone).
- **Shipping any of this in the app would be a different matter.** Using
  Codex's client ID, or the undocumented `chatgpt.com/backend-api` routes,
  from a web app for other people is impersonating another client, and
  pooling or sharing ChatGPT accounts is called out as likely to break the
  usage policies. The sanctioned routes for a third-party app are SIWC with
  its own registered client (05, partners only) and, for open-source and
  local apps, the dynamic registration that 06 tests.
- **`--probe-backend` posts to guessed, undocumented ChatGPT URLs.** That's
  probing a private API. It's opt-in for that reason.
- None of the ChatGPT paths come with an SLA, and OpenAI can change or block
  them at any time.

## What has been tested

- **Real run, 2026-11-23**, on the owner's machine in Docker (results in
  [docs/auth-spike-findings.md](../docs/auth-spike-findings.md)). It
  confirmed the browser PKCE flow with the Codex parameters, the device-code
  endpoints and poll fields, the `chatgpt.com/backend-api/codex/models`
  route, and that the generated aiortc SDP offer is accepted (201 with an
  answer). The token-exchange grant is rejected (`missing organization_id`).
- **06 ran for real the same day** (14:15 UTC): dynamic registration,
  the 127.0.0.1 callback, `resource` in both requests, the plan scope, the
  public `/v1/models` and `/v1/responses` calls all worked. GPT-Live got 401.
- The first run exposed two bugs, fixed afterwards and checked only against
  the mock: the Codex model list (about 0.5 MB) was cut off at 500 KB, and the
  text control then fell back to a model the plan doesn't offer.
- Before that, every flow ran end to end against a **local mock server**,
  including the Docker image (Python 3.12, Node 22, codex-cli 0.171.0) with
  the 03 browser callback coming through the published port 1455.
- 07 (Realtime conversation over WebSocket) ran only against a local mock
  server with `websockets` 15.0.1: typed and spoken turns, the WAV
  conversion (48 kHz stereo in), a 401 at the handshake and an error event.
- Not tested: an actually connected session (media), `--probe-backend` and
  `--extra-live-url`, and the stdlib (non-aiortc) SDP offer against the real
  server.

## Sources

OpenAI:

- Codex authentication: https://developers.openai.com/codex/auth (redirects to https://learn.chatgpt.com/docs/auth)
- API credits for ChatGPT subscribers: https://developers.openai.com/api/docs/guides/chatgpt-api-credits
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
