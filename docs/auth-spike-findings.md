# Auth spike findings: ChatGPT subscription vs. API key (#51)

**Question:** can the app create GPT-Live sessions with a ChatGPT
subscription login instead of a paid OpenAI API key?

**Answer: not for voice, yes for text.** Every ChatGPT login tested got as
far as a valid token, and `POST /v1/live/sessions` refused all of them: `403
Voice session access denied.` for the Codex-client tokens (02–04), `401
rejected_by_access_enforcement` for OpenAI's official plan-usage route (06).
Keep the API key for voice. That official route does serve **text** on the
ChatGPT plan: `/v1/models` and `/v1/responses` worked with its token (that
the call counted against the plan is per OpenAI's docs; usage wasn't
checked). One loose end (the Realtime API answered both kinds of token) is
described below.

Run on 2026-11-23 from the owner's machine in Docker, with the scripts in
[`auth-spike/`](../auth-spike/README.md): 01–05 between 13:17 and 13:20 UTC (05
only records a skip), 06 at 14:15 UTC. The ChatGPT account was on the **Plus** plan. Personal data (email, account, user and organization IDs,
tokens, request IDs) is left out of this page on purpose.

## Results per method

| #   | Method                                                     | Login                 | GPT-Live session                     | Realtime API session                  |
| --- | ---------------------------------------------------------- | --------------------- | ------------------------------------ | ------------------------------------- |
| 01  | API key (service-account key), control                     | n/a                   | ✅ 201, answer SDP                   | ✅ 201, answer SDP                    |
| 02  | Codex CLI login, reused (`codex login --device-auth`)      | ✅                    | ❌ 403 `Voice session access denied.` | ⚠️ 201, answer SDP (see below)        |
| 03  | Browser "Sign in with ChatGPT" (OAuth + PKCE, Codex client) | ✅                    | ❌ 403, same error                    | ⚠️ 201, answer SDP                    |
| 04  | Device code (Codex client)                                 | ✅                    | ❌ 403, same error                    | ⚠️ 201, answer SDP                    |
| 05  | Sign in with ChatGPT, partner client ID                    | ⏭ partners only       | n/a                                  | n/a                                   |
| 06  | Sign in with ChatGPT, plan usage for open-source apps      | ✅ plan scope granted | ❌ 401 `rejected_by_access_enforcement` | ⚠️ 201, answer SDP                    |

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

### The Realtime API loose end

With each ChatGPT token, including 06's plan token,
`POST /v1/realtime/client_secrets` (model `gpt-realtime`) minted an
ephemeral key, and `POST /v1/realtime/calls` with that key answered the SDP
offer with 201. That contradicts the community reports read beforehand
(HTTP 500 or rejected keys), so it's new.

It doesn't change the answer, for three reasons:

1. **Not proven usable.** The test never connected media. Only the SDP
   answer came back; nobody heard audio. A session can still be cut off once
   it starts.
2. **Unknown billing.** The account also owns an API organization, and the
   test can't tell whether such a call would bill that organization, count
   against the subscription, or be blocked later.
3. **Wrong API, and not covered by the docs.** The app is built on
   GPT-Live, whose backend delegation (tools, memory, GitHub) the Realtime
   API doesn't have. For 02–04 the token comes from Codex's OAuth client, so
   shipping it would mean impersonating Codex (see the terms section of the
   [spike README](../auth-spike/README.md)). 06's token is our own sanctioned
   client, but OpenAI's plan-usage docs cover `/v1/models` and `/v1/responses` only and list
   audio input as unsupported. A 201 there may be a gap in enforcement
   rather than a feature, and could close at any time.

If it's ever worth pursuing, it needs its own issue: a connected browser
call with a minted key, then a look at the API organization's usage page.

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
  generated by aiortc); see the loose end above.

## Recommendation

1. **Keep the API key** for voice. The design in
   [architecture.md](architecture.md) stays as it is (it now links here), as
   does its advice: a separate OpenAI project with a spend cap.
2. **Ways to pay less, all with a normal key:**
   - "API credits for ChatGPT subscribers": **Pro** and **Business** plans
     come with monthly API credits that cover GPT-Live and Realtime. **Plus
     isn't eligible**, so this only helps after an upgrade, and only if the
     credits outweigh the price difference.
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

## Sources

The research behind the spike, with links, is in the
[auth-spike README](../auth-spike/README.md#sources). The owner checked
the SIWC partner restriction at https://developers.openai.com/siwc/request-client-id.
