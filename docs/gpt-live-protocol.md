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
| `session.closed` | final usage | ✅ |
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
