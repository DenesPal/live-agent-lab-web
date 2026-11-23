#!/usr/bin/env python3
"""Sign in with ChatGPT (SIWC) using your OWN registered OAuth client.

This is OpenAI's sanctioned route for third-party apps to use a person's
ChatGPT plan ("ChatGPT plan usage" in the SIWC docs). It needs a client ID
from https://developers.openai.com/siwc/request-client-id, so it only runs
once you have one. As of 2026-11-23 that page says SIWC "is currently offered
to a select group of commercial partners", so for this project it stays a stub. The docs only promise /v1/responses for these tokens; the
open question for us is whether /v1/live/sessions accepts them too.

Pass the values OpenAI gives you on registration:
    python3 05_siwc_registered_client.py --client-id app_... \
        [--authorize-url ...] [--token-url ...] [--port 1455] [--callback-path /auth/callback] [--scope "..."]
or set SIWC_CLIENT_ID in the environment.
"""

from __future__ import annotations

import os

import common
import oauth_flows


def main() -> None:
    p = common.arg_parser(__doc__.splitlines()[0])
    p.add_argument("--client-id", default=os.environ.get("SIWC_CLIENT_ID"))
    p.add_argument("--authorize-url", default=f"{common.AUTH_ISSUER}/oauth/authorize")
    p.add_argument("--token-url", default=f"{common.AUTH_ISSUER}/oauth/token")
    p.add_argument("--port", type=int, default=int(os.environ.get("SIWC_REDIRECT_PORT", "1455")))
    p.add_argument("--callback-path", default=os.environ.get("SIWC_CALLBACK_PATH", "/auth/callback"))
    p.add_argument("--scope", default=os.environ.get("SIWC_SCOPE", "openid profile email offline_access"))
    p.add_argument("--no-browser", action="store_true")
    p.add_argument("--save", metavar="PATH", help="save tokens to PATH (outside the repo, mode 0600)")
    opts = p.parse_args()
    report = common.Report("05_siwc_registered_client")

    if not opts.client_id:
        report.add(
            "SIWC client ID",
            "SKIP",
            None,
            "No client ID. Request one at https://developers.openai.com/siwc/request-client-id, "
            "then pass --client-id or set SIWC_CLIENT_ID.",
        )
        report.finish()
        return

    tokens = oauth_flows.browser_pkce_login(
        report=report,
        client_id=opts.client_id,
        authorize_url=opts.authorize_url,
        token_url=opts.token_url,
        port=opts.port,
        callback_path=opts.callback_path,
        scope=opts.scope,
        extra_params={},
        open_browser=not opts.no_browser,
    )
    if tokens:
        account_id = common.account_id_from_tokens(tokens.get("id_token"), tokens.get("access_token"))
        common.save_tokens(opts.save, tokens, account_id)
        common.run_oauth_checks(tokens, opts.client_id, report, opts, "Sign in with ChatGPT (own client)")
    report.finish()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        common.interrupted()
