#!/usr/bin/env python3
"""Sign in with ChatGPT by device code, the way `codex login --device-auth` does.

You get a short code, open the verification page on any device, enter it,
and the script polls until the login completes. Then it runs the shared
checks with the resulting tokens.

Device code login must be switched on first: ChatGPT → Settings → Security
(for workspace accounts, an admin enables it under workspace permissions).
This identifies as the Codex client. Read "Terms of service" in README.md.
"""

from __future__ import annotations

import common
import oauth_flows


def main() -> None:
    p = common.arg_parser(__doc__.splitlines()[0])
    p.add_argument("--client-id", default=common.CODEX_CLIENT_ID)
    p.add_argument("--verification-url", default=f"{common.AUTH_ISSUER}/codex/device")
    p.add_argument("--save", metavar="PATH", help="save tokens to PATH (outside the repo, mode 0600)")
    opts = p.parse_args()
    report = common.Report("04_chatgpt_device_code")

    tokens = oauth_flows.device_code_login(
        report=report,
        client_id=opts.client_id,
        issuer=common.AUTH_ISSUER,
        verification_url=opts.verification_url,
    )
    if tokens:
        account_id = common.account_id_from_tokens(tokens.get("id_token"), tokens.get("access_token"))
        common.save_tokens(opts.save, tokens, account_id)
        common.run_oauth_checks(tokens, opts.client_id, report, opts, "ChatGPT login (device code)")
    report.finish()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        common.interrupted()
