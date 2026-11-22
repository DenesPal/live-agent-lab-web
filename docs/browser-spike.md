# Browser spike — validate the backend-less assumptions

Goal: a throwaway page (plain TS or a bare SvelteKit route) that proves or
kills the no-backend PoC. Use a **separate OpenAI project with a spend cap**.

## Checks

| # | Check | Pass criterion | If it fails |
|---|---|---|---|
| 1 | Create a GPT-Live session from the browser: post SDP offer with the user key, get SDP answer | WebRTC connects, audio both ways | Add SvelteKit session endpoint (option A) |
| 2 | Captions arrive on the data channel | Both speakers' text visible and storable | Investigate event types |
| 3 | Function tool via delegation reaches the browser (`save_memory`) | Call received, result returned, model continues | Re-read delegation docs; consider client delegation |
| 4 | Hosted GitHub MCP tool in the same tool list, authed with a fine-grained PAT, `allowed_tools` set | Model lists and creates issues in the test repo; tools outside the list unseen | Run GitHub as browser function tools over REST |
| 5 | Responses API call from the browser | Summary returned | Same endpoint fallback as #1 |
| 6 | Echo on laptop speakers | No self-interruption in a 5-minute talk | Headphones |
| 7 | Hungarian with English terms | Names/terms transcribed acceptably | Note for prompts / later tidy-up step |
| 8 | `session.close` → `session.closed` with usage | Usage logged | Record usage client-side |

## Record

For each check: result, date, notes, and any doc/API surprises. Update
`architecture.md` §3 and §10 with the outcome.
