#!/usr/bin/env python3
"""Sign in with ChatGPT in the browser, the way Codex CLI does (OAuth + PKCE).

Runs the authorization-code flow against auth.openai.com with Codex's public
client ID and a localhost:1455 callback, then runs the shared checks with the
resulting access token, and again with an API key from the id_token exchange
if OpenAI still issues one.

Close any running `codex login` first: it uses the same port.
This identifies as the Codex client. Read "Terms of service" in README.md.
"""

from __future__ import annotations

import common
import oauth_flows


def main() -> None:
    p = common.arg_parser(__doc__.splitlines()[0])
    p.add_argument("--client-id", default=common.CODEX_CLIENT_ID)
    p.add_argument("--port", type=int, default=1455, help="callback port (Codex's client allows 1455)")
    p.add_argument("--no-browser", action="store_true", help="print the URL instead of opening it")
    p.add_argument("--save", metavar="PATH", help="save tokens to PATH (outside the repo, mode 0600)")
    opts = p.parse_args()
    report = common.Report("03_chatgpt_browser_oauth")

    tokens = oauth_flows.browser_pkce_login(
        report=report,
        client_id=opts.client_id,
        authorize_url=f"{common.AUTH_ISSUER}/oauth/authorize",
        token_url=f"{common.AUTH_ISSUER}/oauth/token",
        port=opts.port,
        callback_path="/auth/callback",
        scope="openid profile email offline_access",
        extra_params={
            # Sent by Codex CLI; they ask auth.openai.com to put org/plan claims into the id_token.
            "id_token_add_organizations": "true",
            "codex_cli_simplified_flow": "true",
            "originator": common.ORIGINATOR,
        },
        open_browser=not opts.no_browser,
    )
    if tokens:
        account_id = common.account_id_from_tokens(tokens.get("id_token"), tokens.get("access_token"))
        common.save_tokens(opts.save, tokens, account_id)
        common.run_oauth_checks(tokens, opts.client_id, report, opts, "ChatGPT login (browser PKCE)")
    report.finish()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        common.interrupted()
