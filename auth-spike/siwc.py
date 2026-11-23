"""Sign in with ChatGPT, "ChatGPT plan usage" for open-source and local apps.

Shared by 06 (the HTTP checks) and 07 (a spoken Realtime conversation). See
06_siwc_open_source_plan.py for what this route is. Kept outside the repo, in
~/.codex/gpt-live-auth-spike/siwc-host.json (the Docker volume in the
container): the stable host ID and the client ID issued at first sign-in,
which OpenAI wants reused. Not secrets. Tokens are never saved.
"""

from __future__ import annotations

import argparse
import json
import os
import secrets
import sys
import uuid
from pathlib import Path
from typing import Optional

import common
import oauth_flows

AUTHORIZE_URL = f"{common.AUTH_ISSUER}/api/accounts/authorize"
TOKEN_URL = f"{common.AUTH_ISSUER}/api/accounts/oauth/token"
RESOURCE = "https://api.openai.com/v1"
SCOPE = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct"
PLAN_SCOPE = "chatgpt.tokens.use.direct"
STATE_FILE = Path(
    os.environ.get("SPIKE_SIWC_STATE", "~/.codex/gpt-live-auth-spike/siwc-host.json")
).expanduser()


def _shown(path: Path) -> str:
    """Path for the report, with the home folder as ~ (keeps usernames out of results/)."""
    try:
        return "~/" + str(path.relative_to(Path.home()))
    except ValueError:
        return str(path)


def load_state() -> dict[str, str]:
    if not STATE_FILE.exists():
        return {}
    try:
        data = json.loads(STATE_FILE.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, ValueError):
        data = None
    if not isinstance(data, dict):
        sys.exit(f"{_shown(STATE_FILE)} is unreadable. Delete it to start a new registration.")
    return {k: v for k, v in data.items() if isinstance(k, str) and isinstance(v, str)}


def save_state(state: dict[str, str]) -> None:
    """Atomic, so a crash mid-write can't lose the client ID OpenAI wants reused."""
    STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
    common.write_private_json(STATE_FILE, state)


def add_args(p: argparse.ArgumentParser) -> None:
    p.add_argument("--port", type=int, default=1455, help="callback port (docs: http://127.0.0.1:1455/auth/callback)")
    p.add_argument("--app-name", default="svelte-gpt-live auth spike", help="agent_name_hint on first registration")
    p.add_argument("--new-registration", action="store_true", help="ignore the saved client ID and register again")
    p.add_argument("--no-browser", action="store_true", help="print the URL instead of opening it")


def sign_in(report: common.Report, opts: argparse.Namespace) -> Optional[common.Credential]:
    """Browser sign-in on the plan route. Returns the plan credential, or None (reported)."""
    state = load_state()
    if not state.get("ext_agent_host_id"):
        state["ext_agent_host_id"] = f"urn:uuid:{uuid.uuid4()}"  # one stable ID per host
        save_state(state)
    host_id = state["ext_agent_host_id"]
    saved_client = None if opts.new_registration else state.get("client_id")
    common.register_id(host_id)
    common.register_id(saved_client)
    report.info(
        "Registration",
        f"host id {common.mask_id(host_id)} from {_shown(STATE_FILE)}\n"
        + (f"returning sign-in with saved client_id {common.mask_id(saved_client)}" if saved_client else "first sign-in: client_id dynamic_agent_client"),
    )

    nonce = secrets.token_urlsafe(24)
    extra = {"resource": RESOURCE, "nonce": nonce, "ext_agent_host_id": host_id}
    if not saved_client:
        extra["agent_name_hint"] = opts.app_name
    issued: list[str] = []

    def keep_client_id(client_id: str) -> None:
        """Save a newly issued client ID before the exchange, so a failed exchange doesn't lose it."""
        issued.append(client_id)
        if client_id != state.get("client_id"):
            state["client_id"] = client_id
            save_state(state)
            report.info("Saved issued client_id", f"{common.mask_id(client_id)} in {_shown(STATE_FILE)}")

    tokens = oauth_flows.browser_pkce_login(
        report=report,
        client_id=saved_client or "dynamic_agent_client",
        authorize_url=AUTHORIZE_URL,
        token_url=TOKEN_URL,
        port=opts.port,
        callback_path="/auth/callback",
        scope=SCOPE,
        extra_params=extra,
        open_browser=not opts.no_browser,
        redirect_host="127.0.0.1",  # the docs require 127.0.0.1; "localhost" is rejected
        token_extra={"resource": RESOURCE},
        expected_client_id=saved_client,
        on_client_id=keep_client_id,
    )
    if not tokens:
        if saved_client:
            print("\nIf you removed this app at chatgpt.com/settings/usage, rerun with --new-registration.")
        return None

    tokens.pop("_issued_client_id", None)
    if not issued and not saved_client:
        report.add("Dynamic registration returned a client_id", "WARN", None, "the redirect had no client_id parameter")

    granted = str(tokens.get("scope", ""))
    report.add(
        "Plan-usage scope granted",
        "PASS" if PLAN_SCOPE in granted.split() else "FAIL",
        None,
        f"scope: {granted or '(not returned)'}"
        + ("" if PLAN_SCOPE in granted.split() else "\n(was 'Use your ChatGPT plan' switched off on the consent page?)"),
    )
    id_claims = common.decode_jwt(tokens.get("id_token")) or {}
    if id_claims:
        report.add(
            "ID token nonce matches",
            "PASS" if id_claims.get("nonce") == nonce else "FAIL",
            None,
            "signature not verified (spike)",
        )

    if PLAN_SCOPE not in granted.split():
        # Without the plan scope a refusal would say nothing about plan tokens.
        report.info("Plan checks", f"skipped: the token lacks {PLAN_SCOPE}")
        return None

    return common.Credential(
        "ChatGPT plan (open-source SIWC)",
        "chatgpt_plan",
        tokens["access_token"],
        id_token=tokens.get("id_token"),
        refresh_token=tokens.get("refresh_token"),
    )
