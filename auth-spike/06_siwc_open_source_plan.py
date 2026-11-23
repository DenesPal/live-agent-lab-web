#!/usr/bin/env python3
"""Sign in with ChatGPT, "ChatGPT plan usage" for open-source and local apps.

OpenAI's documented route for open-source and locally hosted apps to use a
person's ChatGPT plan (https://developers.openai.com/siwc/token-sharing-open-source).
Unlike 03/04 it doesn't borrow Codex's client: on the first sign-in the app
sends client_id "dynamic_agent_client" and gets its own client ID back in the
redirect. It asks for the scope chatgpt.tokens.use.direct ("use your ChatGPT
plan"), and the token is used on the public api.openai.com/v1 endpoints.

The docs promise /v1/models and /v1/responses (store false, stream true,
function tools). They don't mention realtime or GPT-Live, so those checks
show whether voice is reachable this way too.

The sign-in itself lives in siwc.py (07 uses it too). It keeps the stable
host ID and the issued client ID in ~/.codex/gpt-live-auth-spike/siwc-host.json,
outside the repo; not secrets. Tokens are never saved. Revoke the app's access any time at
https://chatgpt.com/settings/usage.
"""

from __future__ import annotations

import common
import siwc


def main() -> None:
    p = common.arg_parser(__doc__.splitlines()[0])
    siwc.add_args(p)
    opts = p.parse_args()
    report = common.Report("06_siwc_open_source_plan")
    cred = siwc.sign_in(report, opts)
    if cred:
        common.run_checks(cred, report, opts)
    report.finish()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        common.interrupted()
