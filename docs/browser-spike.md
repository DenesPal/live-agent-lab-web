# Browser spike — validate the backend-less assumptions

Goal: a throwaway page that proves or kills the no-backend PoC. Use a
**separate OpenAI project with a spend cap**.

The spike page lives in `spike/` and is not committed (see `spike/README.md`).

## Checks

| # | Check | Pass criterion | If it fails |
|---|---|---|---|
| 0 | CORS: api.openai.com readable from the browser | Any HTTP status returned to the page | Proxy mode / session endpoint |
| 1 | Create a GPT-Live session from the browser: post SDP offer with the user key, get SDP answer | WebRTC connects, audio both ways | Add SvelteKit session endpoint (option A) |
| 2 | Captions arrive on the data channel | Both speakers' text visible and storable | Investigate event types |
| 3 | Function tool via delegation reaches the browser (`save_memory`) | Call received, result returned, model continues | Re-read delegation docs; consider client delegation |
| 4 | Hosted GitHub MCP tool in the same tool list, authed with a fine-grained PAT, `allowed_tools` set | Model lists and creates issues in the test repo; tools outside the list unseen | Run GitHub as browser function tools over REST |
| 5 | Responses API call from the browser | Summary returned | Same endpoint fallback as #1 |
| 6 | Echo on laptop speakers | No self-interruption in a 5-minute talk | Headphones |
| 7 | Hungarian with English terms | Names/terms transcribed acceptably | Note for prompts / later tidy-up step |
| 8 | `session.close` → `session.closed` with usage | Usage logged | Record usage client-side |

## Results — run of 2026-11-21

Mode: **direct** (no proxy). Verdict: **the backend-less PoC is viable.**

| # | Result | Notes |
|---|---|---|
| 0 | ✅ pass | All three probes readable from the browser. Empty-body errors as expected ("missing required parameter model", "only WebRTC transport is supported"); `/v1/models` listed models. |
| 1 | ✅ pass | Session created straight from the browser with the user's key; two-way audio. |
| 2 | ✅ pass | Both speakers in the transcript pane; captions arrive on the `oai-events` data channel. |
| 3 | ✅ pass | `save_memory` calls reached the browser and the session resumed. First run: fired only when nudged; fixed by naming the tools in the voice prompt (follow-up run below). |
| 4 | ✅ pass | Function tool and hosted GitHub MCP work together in one session. Listed issues and read one back; follow-up run created and closed an issue. |
| 5 | ✅ pass | Responses API callable from the browser; the stop-hook path works. |
| 6 | ✅ pass | Tested on laptop speakers (2026-11-22): no echo or self-interruption. |
| 7 | ✅ pass | Understood and spoke Hungarian; English terms (GitHub, MCP) transcribed correctly. |
| 8 | ✅ pass | `session.closed` received with usage. Usage updates also arrive during the session. |

### Setup used

- GitHub fine-grained PAT: one test repo; **Issues** read/write, **Contents**
  read-only, Metadata read-only (automatic); everything else none.
- MCP server URL `https://api.githubcopilot.com/mcp/` (all toolsets;
  `…/mcp/x/issues` would hide file reading). `allowed_tools` cleared for this
  run.
- Project boards: out of reach with a fine-grained token on a personal
  account (needs a classic token with project scope). Not needed.

### Assumptions confirmed

- The browser may call `POST /v1/live/sessions` and `POST /v1/responses`
  directly (CORS allowed).
- Backend `response.event` envelopes (function calls, MCP items) arrive on the
  WebRTC data channel, not only on WebSocket or sideband.
- Function results sent with `response.item.create` + `response.create`
  resume the backend.

## Follow-up run — 2026-11-22

Added to the **voice** instructions:

> You have two tools through the backend: save_memory, for anything the user
> asks you to remember, and GitHub, for issues and files in the test repo.
> Use them without being asked.

Results:

- ✅ Delegation now works without nudging: "remember …" saved to memory;
  GitHub requests went straight to MCP.
- ✅ Listed all issues including closed ones, and reported the comment count
  of #1 correctly.
- ✅ Created an issue ("spike test") and closed it, through hosted MCP with
  the fine-grained PAT.

**Conclusion:** the spike is complete; the backend-less approach is proven for
reads and writes.

### Still open

- ❓ Record the real GitHub MCP tool names from the log and set
  `allowed_tools` to the minimal list (issue #16).

Echo on laptop speakers: ✅ tested 2026-11-22, no problems.
