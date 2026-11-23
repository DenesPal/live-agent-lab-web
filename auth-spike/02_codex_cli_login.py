#!/usr/bin/env python3
"""Reuse the login that the official Codex CLI already made (~/.codex/auth.json).

The least intrusive way to test the ChatGPT login: Codex itself does the
sign-in, this script only reads the token file. Log in first with either
    codex login                 # browser "Sign in with ChatGPT"
    codex login --device-auth   # device code (enable it in ChatGPT settings first)
then run this. If the access token has expired, run any `codex` command once
so Codex refreshes it. This script never refreshes or writes the file, so it
cannot break your Codex login.

It also accepts a file saved by 03/04 with --save (same shape).
If Codex keeps tokens in the OS keyring instead of a file, set
`cli_auth_credentials_store = "file"` in ~/.codex/config.toml and log in again.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import common


def main() -> None:
    p = common.arg_parser(__doc__.splitlines()[0])
    default = Path(os.environ.get("CODEX_HOME", "~/.codex")).expanduser() / "auth.json"
    p.add_argument("--auth-file", default=str(default), help=f"token file (default: {default})")
    opts = p.parse_args()
    report = common.Report("02_codex_cli_login")

    path = Path(opts.auth_file).expanduser()
    if not path.exists():
        report.add(
            "Read Codex auth file",
            "FAIL",
            None,
            f"{path} not found. Run `codex login` (or `codex login --device-auth`) first.\n"
            "If Codex stores tokens in the keyring, set cli_auth_credentials_store = \"file\" in ~/.codex/config.toml.",
        )
        report.finish()
        return
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, ValueError) as e:
        data, problem = None, f"could not be read as JSON ({type(e).__name__})"
    else:
        problem = "is not a JSON object"
    tokens = data.get("tokens") if isinstance(data, dict) else None
    if isinstance(data, dict) and tokens is not None and not isinstance(tokens, dict):
        problem = 'has a "tokens" entry that is not an object'
    if not isinstance(data, dict) or not isinstance(tokens, (dict, type(None))):
        report.add(
            "Read Codex auth file",
            "FAIL",
            None,
            f"{path} {problem}. Contents not shown. Log in again with `codex login` "
            "(or `codex login --device-auth`) to rewrite it, or point --auth-file at another file.",
        )
        report.finish()
        return
    tokens = tokens or {}
    api_key = data.get("OPENAI_API_KEY")
    api_key = api_key if isinstance(api_key, str) else None
    common.register_secret(api_key)
    for k, v in tokens.items():
        if isinstance(v, str):
            # *_token values are secrets; the rest (account_id, owner ids) are identifiers.
            (common.register_secret if k.endswith("token") else common.register_id)(v)

    access = tokens.get("access_token")
    access = access if isinstance(access, str) and access else None
    report.add(
        "Read Codex auth file",
        "PASS" if access else "FAIL",
        None,
        f"auth_mode: {data.get('auth_mode', '(not set)')}\n"
        f"last_refresh: {data.get('last_refresh', '(not set)')}\n"
        f"tokens present: {', '.join(k for k, v in tokens.items() if v) or 'none'}\n"
        f"OPENAI_API_KEY in file: {common.mask(api_key) if api_key else 'no'}",
    )
    if access:
        claims = common.decode_jwt(access) or {}
        exp = claims.get("exp")
        if isinstance(exp, (int, float)):
            import time

            if exp < time.time():
                report.add(
                    "Access token still valid",
                    "FAIL",
                    None,
                    "Expired. Run any `codex` command once so Codex refreshes it, then rerun this script.",
                )
                report.finish()
                return
        common.run_oauth_checks(tokens, common.CODEX_CLIENT_ID, report, opts, "ChatGPT login via Codex CLI")

    if api_key:
        # Older Codex versions stored an API key obtained by token exchange here.
        common.run_checks(common.Credential("API key stored by Codex", "api_key", api_key), report, opts)
    report.finish()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        common.interrupted()
