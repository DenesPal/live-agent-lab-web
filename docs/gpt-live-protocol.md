# GPT-Live protocol notes (as used by the spike)

What the browser spike actually sent and received, so the app can be built
without the spike page. The spike page itself (`spike/index.html`) is local
and git-ignored.

Sources: OpenAI guides "GPT-Live over WebRTC", "Delegation and tools",
"Getting started with GPT-Live" (read 2026-11-21), plus spike runs on
2026-11-21 and 2026-11-22. Model names and event details move quickly;
recheck the docs when something breaks.

Legend: ✅ confirmed in the spike · 💎 from the docs, not exercised ·
❓ assumption.

## 1. Session creation (browser, direct)

✅ The browser may call the API directly (CORS allowed), with the user's key.

```ts
const mic = await navigator.mediaDevices.getUserMedia({
  audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
});
const pc = new RTCPeerConnection();
pc.ontrack = (e) => { audioEl.srcObject = e.streams[0]; };
pc.addTrack(mic.getAudioTracks()[0], mic);
const dc = pc.createDataChannel('oai-events');   // before createOffer
await pc.setLocalDescription(await pc.createOffer());
await waitForIceGatheringComplete(pc);            // spike: with a 3 s cap

const r = await fetch(`${apiBase}/v1/live/sessions`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
  body: JSON.stringify({ session, transport: { type: 'webrtc', sdp: pc.localDescription.sdp } }),
});
// 201 → { session: { id, ... }, transport: { sdp } }
await pc.setRemoteDescription({ type: 'answer', sdp: json.transport.sdp });
```

- `apiBase` = `https://api.openai.com`. Keep it configurable for a future
  session endpoint.
- 💎 Do **not** send `session.start` on the data channel; the HTTP call
  starts the session. Wait for `session.started` before sending commands.
- 💎 Creating a WebRTC session bills 15 s up front, credited later.
- 💎 No ephemeral client keys exist for GPT-Live.
- Mic needs HTTPS or localhost.
- Docs show both `gpt-live-1` and `gpt-live-1.1`; the spike used
  `gpt-live-1.1`. Keep the model a setting.

## 2. Session config

```ts
const session = {
  model: 'gpt-live-1.1',
  instructions: voicePrompt,                 // short; MUST name the tools
  audio: { output: { voice: 'marin' } },     // optional; omit for the default
  delegation: {
    type: 'responses',
    responses: {
      model: 'gpt-6-luna',                   // backend reasoning model
      instructions: backendPrompt,           // detail, memory, repos
      tool_choice: 'auto',
      parallel_tool_calls: false,
      tools: [saveMemoryTool, githubMcpTool],
    },
  },
};
```

✅ The voice goes under `session.audio.output.voice` (Playground example
below; the real session logs echo `"audio":{"output":{"voice":"marin"}}` when
none was sent). A top-level `session.voice` fails with
`HTTP 400: Unknown parameter: 'session.voice'.` (#39).

💎 `session.update` with changes under `session.delegation.responses` updates
these mid-session; the delegation mode itself can't change.

### OpenAI Playground example

```json
{
  "model": "gpt-live-1.1",
  "instructions": "You are a friendly assistant.",
  "wake_policy": {
    "type": "speech",
    "vad_threshold": 0.5
  },
  "idle_timeout_s": 5,
  "audio": {
    "output": {
      "voice": "willow"
    }
  },
  "delegation": {
    "type": "responses",
    "responses": {
      "parallel_tool_calls": false,
      "model": "gpt-6.2-sol",
      "instructions": "Reasoning prompt.",
      "reasoning": {
        "effort": "low"
      },
      "tools": [
        {
          "type": "web_search"
        }
      ]
    }
  }
}
```

### Function tool (✅)

```ts
const saveMemoryTool = {
  type: 'function',
  name: 'save_memory',
  description: "Save a fact, decision or note to memory. Use scope 'project' unless the user explicitly asks for global memory.",
  parameters: {
    type: 'object',
    properties: {
      scope: { type: 'string', enum: ['project', 'global'] },
      text: { type: 'string', description: 'What to remember, one short statement.' },
    },
    required: ['scope', 'text'],
    additionalProperties: false,
  },
  strict: true,
};
```

### Hosted GitHub MCP tool (✅)

```ts
const githubMcpTool = {
  type: 'mcp',
  server_label: 'github',
  server_url: 'https://api.githubcopilot.com/mcp/',   // all toolsets
  headers: { Authorization: `Bearer ${githubPat}` },
  require_approval: 'never',
  // allowed_tools: [...]   // cleared in the spike; set the minimal list (#16)
};
```

- ✅ Works with a fine-grained PAT: selected repo; Issues read/write,
  Contents read-only, Metadata read-only.
- 💎 `…/mcp/x/<toolset>` (e.g. `x/issues`) restricts toolsets.
- ❓ The `headers` form worked; an `authorization` field also exists in the
  docs and was not tried.

## 3. Voice prompt lesson (✅)

Without naming the tools in the **voice** prompt, the voice model did not
delegate ("remember this" did nothing; it doubted it had GitHub access).
This addition fixed it:

> You have two tools through the backend: save_memory, for anything the user
> asks you to remember, and GitHub, for issues and files in the test repo.
> Use them without being asked.

The backend prompt should also carry the repo name(s), so the model doesn't
guess the repository.

## 4. Data channel events (received)

| Event `type` | Use | Status |
|---|---|---|
| `session.started` | session is live | ✅ |
| `session.input_transcript.delta` | user speech text | ✅ |
| `session.output_transcript.delta` | assistant speech text | ✅ |
| `session.usage.updated` (name as logged) | usage during the session | ✅ seen; ❓ exact name, check the log |
| `response.event` | envelope for backend events, see §5 | ✅ |
| `session.closed` | final usage (seconds, §9) | ✅ |
| `error` | errors | 💎 |

❓ The delta text field: the spike read `ev.delta ?? ev.text ?? ev.content`.
Log one event and pin the real field in the typed dispatcher.

Audio never travels on the data channel (no `input_audio.append` /
`output_audio.delta`); it's on the media tracks.

## 5. Backend events and function calls (✅ on the data channel)

```json
{
  "type": "response.event",
  "event_id": "…",
  "delegation_id": "item_…",
  "event": { "type": "response.output_item.done", "item": { "type": "function_call", "call_id": "…", "name": "save_memory", "arguments": "{…}" } }
}
```

- Dispatch on `envelope.event.type`; take the item from `event.item`.
- `function_call` in `response.output_item.done` → run the tool. 💎 Don't read
  calls from `response.completed` (its `output` is empty) and don't rely on
  arguments-done events.
- `mcp_list_tools` item → the GitHub tools the model sees (log the names).
- `mcp_call` item: `added` = started, `done` = finished (`output` or
  `error`). No result needs to be sent back.
- ❓ `web_search_call` item (built-in `web_search` tool, #38): `added` = started,
  `done` = finished, `status` `completed` or `failed`, `action` =
  `{ type: 'search', query | queries, sources? }`, `{ type: 'open_page', url }`
  or `{ type: 'find_in_page', url, pattern }`. Shape from the Responses API
  docs; not yet seen in a GPT-Live log. `sources` only comes with
  `include: ['web_search_call.action.sources']` on the request, which the
  app doesn't send (❓ whether delegation accepts `include`). No result needs
  to be sent back.
- ❓ Citations: the backend's `message` item (`response.output_item.done`)
  carries `content[].annotations[]` with `{ type: 'url_citation', url, title,
  start_index, end_index }` for web-derived answers; the app shows them as a
  "Sources" line with links. The
  real session log already shows `tool_usage.web_search.num_requests` on
  delegated responses.
- ❓ The backend's `message` item (`response.output_item.done`, `role`
  `assistant`) also carries the answer text in `content[].text` (`output_text`
  parts); the app keeps it as the "Reasoning model" entry of the work panel
  (#107). Shape from the Responses API docs; not yet seen in a GPT-Live log.
- 💎 `mcp_approval_request` only appears if `require_approval` isn't `never`;
  answer with `mcp_approval_response` (`approval_request_id`, `approve`).

### Returning a function result (✅)

```ts
dc.send(JSON.stringify({
  type: 'response.item.create',
  event_id: uniqueId(),
  item: { type: 'function_call_output', call_id, output: JSON.stringify(result) },
}));
dc.send(JSON.stringify({ type: 'response.create', event_id: uniqueId() }));
```

Appending the item alone doesn't resume the backend; `response.create` does.
The spike did not need `delegation_id` on `response.create`.

## 6. Closing (✅)

```ts
dc.send(JSON.stringify({ type: 'session.close', event_id: uniqueId() }));
// wait for 'session.closed' (carries usage), spike timeout 15 s
// then: stop mic tracks, close dc and pc
```

## 7. Responses API from the browser (✅, stop hook)

```ts
const r = await fetch(`${apiBase}/v1/responses`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
  body: JSON.stringify({ model, instructions, input: transcriptText }),
});
const text = (json.output ?? []).flatMap((o) => o.content ?? []).map((c) => c.text).filter(Boolean).join('\n');
```

For M2.5 use structured output (`text.format` with a JSON schema) for the
summary and memory update.

## 8. Models list (❓ not yet run against the real API, #37)

```ts
const r = await fetch(`${apiBase}/v1/models`, { headers: { Authorization: `Bearer ${key}` } });
// 200 → { object: 'list', data: [{ id, object: 'model', created, owned_by }, …] }
```

💎 The standard OpenAI models endpoint; the app assumes it allows CORS like
`/v1/responses` does, and that GPT-Live models (`gpt-live-…`) appear in it.
Both are unverified: if either is wrong, the settings fall back to typing the
model id.

## 9. Usage and cost (#88)

No call returns a price. The app estimates a conversation's cost from usage
and a price table (`src/lib/pricing.ts`, dated; update it there). Checked
2026-11-23.

- ✅ **Voice:** `session.usage.updated` (about once a minute, cumulative) and
  `session.closed` carry `usage` in **seconds**, not tokens. Real sessions
  send `{ "active_seconds": 30, "paused_seconds": 0, "seconds": 30 }`;
  Microsoft's GPT-Live reference shows only `{ "seconds": 128 }` (then all of
  it counts as active). 💎 `gpt-live-1.1` (and `gpt-live-1`) cost $0.05 per
  active minute and $0.02 per standby (paused) minute, billed per second. The
  15 s billed at session creation is credited back later.
- ❓ **Delegated reasoning:** billed separately at the reasoning model's token
  rates. The token counts come in the `response.completed` (or
  `response.incomplete` / `response.failed`) event inside `response.event`,
  as the Responses API `usage`: `input_tokens`,
  `input_tokens_details.cached_tokens`, `output_tokens`,
  `output_tokens_details.reasoning_tokens`. ✅ `response.created` already
  shows `"usage": null` and `tool_usage.web_search.num_requests`, but a
  completed delegated response with usage filled in hasn't been logged yet.
  The app counts each response id once.
- 💎 **Web search:** $10 per 1,000 calls; the pages read are billed as input
  tokens of the reasoning model.
- ✅ **Stop hook:** the `/v1/responses` reply carries the same `usage` object.

Not modelled: long-context rates (over 272K input tokens per request),
cache-write surcharges, Batch/Flex/priority tiers.

## 10. Typed text and images from the user (#117)

Sources: OpenAI "Delegation and tools in GPT-Live" and the Live primary
WebSocket reference (read 2026-11-24). Tested live by the owner on
2026-11-24: a typed message and a pasted screenshot both reached the backend,
which described the image correctly.

- 💎 The Live voice frontend doesn't take images. Typed values and images go
  to the **Responses backend** as user input with `response.item.create`, and
  `response.create` asks it to answer ("appending an item alone does not
  resume the backend"; both need Responses delegation). The backend reads the
  image and returns text for GPT-Live to speak.

```ts
dc.send(JSON.stringify({
  type: 'response.item.create',
  event_id: uniqueId(),
  item: {
    type: 'message',
    role: 'user',
    content: [
      { type: 'input_text', text: 'Typed by the user:\nWhy does this fail?' },
      { type: 'input_image', image_url: 'data:image/jpeg;base64,…', detail: 'auto' },
    ],
  },
}));
dc.send(JSON.stringify({ type: 'response.create', event_id: uniqueId() }));
```

- 💎 The docs' image example uses a sideband WebSocket and warns that "a
  WebRTC data channel's message limit can be smaller" for large image events.
  ✅ The browser's data channel accepts `response.item.create` with an
  `input_image` (a pasted screenshot, re-encoded as below), and the backend
  sees the image (tested live 2026-11-24).
- ❓ Message size: the limit is the peer connection's
  `sctp.maxMessageSize`, the smaller of the browser's own (256 KiB in Chrome
  and Safari) and the server's SDP `a=max-message-size`, which defaults to
  64 KiB when the answer doesn't carry one. Whether OpenAI's answer sets it is
  unknown. The app reads `pc.sctp.maxMessageSize` when it sends (capped at
  250,000 bytes; the dev log prints it with each typed message) and sizes
  everything to it: images are scaled and re-encoded as JPEG to fit (at most
  180,000 characters, less on a smaller limit), and when text plus images
  don't fit in one event, the text and each image go as separate user
  messages, one `response.create` after all of them. Every piece is checked
  before anything is sent.
- Typed text starts with `Typed by the user:` so the backend can tell it from
  other user input.
- ❓ Files (#133, not yet tested live): a PDF goes in the same user message as
  `{ type: 'input_file', filename, file_data: 'data:application/pdf;base64,…' }`
  (the Responses API's file input). Text-like files are read in the browser and
  sent as `input_text` (`Text file "name", attached by the user…:` … `END <random mark>`: the mark
  is new for each message, so a file can't fake its own end or a `Typed by the
  user:` line; at most 300,000 characters of text files per message), split into `(part i of n)` messages when one doesn't fit the data
  channel; every part is checked before anything is sent. The whole PDF has to
  fit one event, so with the 180,000 character limit a PDF can be about 130 KB;
  `/v1/files` upload with a `file_id` (❓ untested, needs CORS) would lift that.
  Any other file (docx, xlsx, zip, audio…) goes the same way with its own MIME
  type in the data URL (`application/octet-stream` when the browser has none),
  and the app leaves it to OpenAI to take or refuse it. ❓ Untested: which types
  the backend reads, and what its refusal looks like. The app expects a
  top-level `error` event, which it shows in the page's alert like any other
  API error; the "You sent" card stays (see "Not handled" below). `.env`, `.pem`,
  `.key`, SSH keys, `.netrc`, `.npmrc` and similar files are refused by the app, since
  they hold secrets. A file the app can't tell is text (NUL bytes) goes as a file too.
- ❓ `response.create` while a backend response is running, or while another
  `response.create` is on its way, may be refused (the Realtime API answers
  `conversation_already_has_active_response`). The app adds the items at once
  but asks for an answer only when no response runs, none was requested and
  not yet started (its own or a tool result's), and no local function tool is
  still running. After a response ends (`response.completed`, `.incomplete`
  or `.failed`) it waits 400 ms: if the next response starts by itself (after
  a tool result), that one sees the items and nothing more is sent. Input
  added while a request was in flight gets its own request afterwards. A
  top-level `error` clears a request in flight; after 45 s of waiting the app
  asks anyway, so a response whose end never arrives can't hold input back.
  If `response.create` can't be sent it tries again every 400 ms until it is
  sent or the session ends; its own request that gets neither
  `response.created` nor `error` within 45 s is asked again, and after 3
  requests for the same input that were refused or got no answer it gives up
  (a warning in the console; the items stay in the conversation for the next
  turn).
- ❓ Items added while a function call waits for its output land between the
  `function_call` and its `function_call_output`; whether the backend accepts
  that order is unknown.
- Not handled: an `error` event about a typed item isn't tied back to it, so
  its "You sent" card stays even if the server refused it.
- ❓ That the backend's answer is spoken by the voice model like a delegated
  answer, and that the user message item comes back as a `message` item with
  `role: 'user'` (the app ignores those for the work panel).
- 💎 Alternatives not used: `session.instructions.append` (plain text, at most
  500 tokens, goes to the voice model and "is included in future backend
  delegations") takes no images; `session.input` seeds text history only at
  start.
- If images don't work over the data channel, the documented route is a
  sideband WebSocket to the same session, which needs a server holding the
  key (not in the PoC), or uploading the image (`/v1/files`) and sending
  `input_image` with a `file_id` (❓ untested, needs CORS).

## 11. Client delegation (#138)

Source: OpenAI's "Delegation and tools in GPT-Live" guide, client delegation sections
(read 2026-12-03). Nothing in this section has been run against the live API from this app
yet; ✅ marks only what the real session log below already shows.

- 💎 **Session config:** `delegation: { type: 'client' }`. No `responses` block: the app
  chooses the backend model, instructions and tools in its own requests. Optional
  `delegation.acknowledgement_delay_ms` delays GPT-Live's automatic spoken acknowledgement
  (not used; the default acknowledgement stays).
- ✅ **The request:** `session.delegation.created`, as the log below shows for Responses
  delegation (there with `target: 'responses'` and a `response_id`):

  ```json
  { "type": "session.delegation.created", "event_id": "event_…", "offset_ms": 1000,
    "delegation": { "id": "item_…", "type": "delegation", "target": "client" } }
  ```

  It carries no text of the user's request. `offset_ms` is a position on the same timeline
  as the transcript deltas. Keep `delegation.id`.
- ✅ **Transcript deltas** carry the timeline (seen in the log below):
  `{ "type": "session.input_transcript.delta", "start_ms": 3200, "end_ms": 3400, "delta": " Hello" }`
  and the same for `session.output_transcript.delta`. The app orders both speakers'
  deltas by `start_ms` and treats a user delta that starts before the voice's previous
  `end_ms` as an interruption. ❓ Whether the output deltas follow what was actually
  spoken or what was generated, and so whether words after an interruption were heard;
  ❓ whether the user's transcript can arrive after `session.delegation.created` (the app
  waits a little in case it does, `SETTLE` in `client-delegation.ts`).
- 💎 **Returning a result:**

  ```ts
  dc.send(JSON.stringify({
    type: 'session.commentary.append',     // the voice says it, paraphrased
    event_id: uniqueId(),
    delegation_id: 'item_…',               // or null for general session context
    content: 'The order shipped today.',   // plain string, at most 500 tokens
  }));
  ```

  `session.thinking.append` (same fields) is background the voice can use without saying it;
  the app uses it only to tell a delegation that a newer one covers it.
  `session.instructions.append` is for redirecting the conversation (not used). Several
  appends may share one id. Acknowledgements: `session.commentary.appended`,
  `session.thinking.appended`, with `client_event_id` and `start_ms`/`end_ms` (seen live, 2026-12-03; the
  app knows them but doesn't read them). A
  non-null `delegation_id` must be a known client delegation. ❓ Whether commentary with
  `delegation_id: null` is spoken, which typed input relies on.
- 💎 Typed text and images need no event to GPT-Live: they go to the backend the app runs.
- 💎 The app's own backend requests are `POST /v1/responses` calls
  (§7) with `stream: true` (#156) and the Responses API's tool formats; the hosted `mcp` and `web_search` tools and
  function tools are the same definitions as in §2. ❓ `include:
  ['web_search_call.action.sources']` and `service_tier: 'priority'` are accepted as the
  Responses API reference says; both are sent only when wanted.

- 💎 **The stream (#156).** `text/event-stream`: blocks separated by a blank line, each with
  `event:` and `data:` lines (the JSON in `data` has the same `type`; `data: [DONE]` is
  ignored). Used (docs: Responses API streaming events; ❓ not yet seen from this app):
  `response.output_item.added` and `.done` with `item` (`mcp_call`, `web_search_call`,
  `mcp_list_tools` shown at once; `function_call` and `message` wait), and the terminal
  `response.completed`, `response.incomplete` and `response.failed` with the whole `response`
  (output, `usage`, `error`). `error` (`code`, `message`) fails the request. Everything else
  (`response.created`, `…delta`, `response.web_search_call.searching` …) is ignored.

## Logs of a real session from the browser's console

```JSON
browser.ts:8 [live] session created live_u2_EnKeBp1o1VDTMfoxkBnOMlN331MQw1ty
browser.ts:8 [live] peer connection connecting
browser.ts:8 [live] peer connection connected
browser.ts:8 [live] first event type session.started: {"event_id":"event_EnKeBf4WD9jTom8Hacl8e","type":"session.started","session":{"id":"live_u2_EnKeBp1o1VDTMfoxkBnOMlN331MQw1ty","expires_at":1795433347,"model":"gpt-live-1.1","instructions":"Live voice planning colleague; short replies; delegates memory, repo and tool work to backend.","audio":{"output":{"voice":"marin"}},"delegation":{"type":"responses","responses":{"model":"gpt-6.1-terra","instructions":"Reasoning backend for a voice planner: brief spoken answers; memory, issue drafts, GitHub tools.","tools":[{"type":"function","name":"save_memory","description":"Save a fact, decision or note to memory (default scope: project).","parameters":{"type":"object","properties":{"scope":{"type":"string","enum":["project","global"]},"text":{"type":"string","description":"What to remember, one short statement."}},"required":["scope","text"],"additionalProperties":false},"strict":true},{"type":"function","name":"draft_issues","description":"Show proposed GitHub issues as draft cards before creating them.","parameters":{"type":"object","properties":{"repo":{"type":"string","description":"The repository, as owner/name, from the project repository list."},"issues":{"type":"array","items":{"type":"object","properties":{"title":{"type":"string","description":"Short issue title."},"body":{"type":"string","description":"Issue body in markdown: context, acceptance criteria."},"labels":{"type":"array","items":{"type":"string"},"description":"Labels, or an empty list."}},"required":["title","body","labels"],"additionalProperties":false}}},"required":["repo","issues"],"additionalProperties":false},"strict":true},{"type":"mcp","server_label":"github","server_url":"https://api.githubcopilot.com/mcp/","require_approval":"never","allowed_tools":["list_issues","search_issues","issue_read","issue_write","add_issue_comment","get_file_contents","search_code"]}],"tool_choice":"auto","parallel_tool_calls":false}},"status":"active","input":[]}}
browser.ts:8 [live] first event type session.input_transcript.delta: {"type":"session.input_transcript.delta","start_ms":3200,"end_ms":3400,"delta":" Hello","event_id":"event_EnKeFmQsIB7XV1CEuWN1K"}
browser.ts:8 [live] first event type session.output_transcript.delta: {"type":"session.output_transcript.delta","start_ms":3400,"end_ms":3600,"delta":" Hey.","event_id":"event_EnKeFDKmbwPFVPYXxEeN2"}
browser.ts:8 [live] first event type session.usage.updated: {"event_id":"event_EnKeQ2F4eapoZwzvdqb99","type":"session.usage.updated","context_window":{"usage_ratio":0.0120390625},"usage":{"active_seconds":15,"paused_seconds":0,"seconds":15}}
browser.ts:8 [live] unknown event type session.delegation.created: {"type":"session.delegation.created","offset_ms":22000,"delegation":{"id":"item_EnKeYzBBgiVNomERgvxCs","type":"delegation","response_id":"resp_0c429abc6f6ca46f006b04077a958c87d19393cf73ce1a594e","target":"responses"},"event_id":"event_EnKeY601jMm1DemcN9ym7"}
browser.ts:8 [live] first event type response.event: {"event_id":"event_EnKeY7dsw43TilI1C8ruW","type":"response.event","delegation_id":"item_EnKeYzBBgiVNomERgvxCs","event":{"type":"response.created","response":{"id":"resp_0c429abc6f6ca46f006b04077a958c87d19393cf73ce1a594e","object":"response","created_at":1795426170,"status":"in_progress","access_programs":{"cyber":"standard"},"background":false,"completed_at":null,"error":null,"frequency_penalty":0,"image":{"context_compression":"enabled"},"incomplete_details":null,"input_transformations":[],"instructions":null,"max_output_tokens":null,"max_tool_calls":null,"model":"gpt-6.1-terra","moderation":null,"output":[],"parallel_tool_calls":false,"presence_penalty":0,"previous_response_id":"resp_0c429abc6f6ca46f016b040763e1f887d1b0cfeac618864bf0","prompt_cache_key":"live:deff1aa513f0a14290d9cb21c3f4b298b1e64ca67b372f5a0b3dd061f39","prompt_cache_retention":"24h","reasoning":{"context":"all_turns","effort":"medium","mode":"standard","summary":null},"safety_identifier":null,"service_tier":"auto","store":true,"temperature":1,"text":{"format":{"type":"text"},"verbosity":"medium"},"tool_choice":"auto","tool_usage":{"image_gen":{"input_tokens":0,"input_tokens_details":{"image_tokens":0,"text_tokens":0},"output_tokens":0,"output_tokens_details":{"image_tokens":0,"text_tokens":0},"total_tokens":0},"web_search":{"num_requests":0}},"tools":[],"top_logprobs":0,"top_p":0.98,"truncation":"disabled","usage":null,"user":"user-0oPSHDyqV2x9Bu6CDSageYvk","metadata":{}},"sequence_number":0}}
browser.ts:8 [live] first event type session.closed: {"event_id":"event_EnKehM0JRb9T0TOahhx8h","type":"session.closed","reason":"close_requested","session":{"id":"live_u2_EnKeBp1o1VDTMfoxkBnOMlN331MQw1ty","expires_at":1795433347,"model":"gpt-live-1.1","instructions":"Live voice planning colleague; short replies; delegates memory, repo and tool work to backend.","audio":{"output":{"voice":"marin"}},"delegation":{"type":"responses","responses":{"model":"gpt-6.1-terra","instructions":"Reasoning backend for a voice planner: brief spoken answers; memory, issue drafts, GitHub tools.","tools":[{"type":"function","name":"save_memory","description":"Save a fact, decision or note to memory (default scope: project).","parameters":{"type":"object","properties":{"scope":{"type":"string","enum":["project","global"]},"text":{"type":"string","description":"What to remember, one short statement."}},"required":["scope","text"],"additionalProperties":false},"strict":true},{"type":"function","name":"draft_issues","description":"Show proposed GitHub issues as draft cards before creating them.","parameters":{"type":"object","properties":{"repo":{"type":"string","description":"The repository, as owner/name, from the project repository list."},"issues":{"type":"array","items":{"type":"object","properties":{"title":{"type":"string","description":"Short issue title."},"body":{"type":"string","description":"Issue body in markdown: context, acceptance criteria."},"labels":{"type":"array","items":{"type":"string"},"description":"Labels, or an empty list."}},"required":["title","body","labels"],"additionalProperties":false}}},"required":["repo","issues"],"additionalProperties":false},"strict":true},{"type":"mcp","server_label":"github","server_url":"https://api.githubcopilot.com/mcp/","require_approval":"never","allowed_tools":["list_issues","search_issues","issue_read","issue_write","add_issue_comment","get_file_contents","search_code"]}],"tool_choice":"auto","parallel_tool_calls":false}},"status":"active","input":[]},"usage":{"active_seconds":30,"paused_seconds":0,"seconds":30},"client_event_id":"evt_62bd5d3e-5c69-4cff-956a-7fbe6f68d67b"}
```
