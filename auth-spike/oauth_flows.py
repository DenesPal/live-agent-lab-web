"""The two interactive ChatGPT login flows (browser PKCE and device code).

Used by 03, 04, 05 and 06. Constants for the Codex client come from community
reimplementations of the Codex CLI login and from the Codex source; see the
README's sources. Every value can be overridden from the command line.
"""

from __future__ import annotations

import html
from http.server import BaseHTTPRequestHandler, HTTPServer
import secrets
import threading
import time
import urllib.parse
import webbrowser
from typing import Any, Optional

import common
from common import Report, http, mask  # noqa: F401 - `http` is the urllib helper


# ---------------------------------------------------------------------------
# Browser: authorization code + PKCE with a localhost callback
# ---------------------------------------------------------------------------


def browser_pkce_login(
    *,
    report: Report,
    client_id: str,
    authorize_url: str,
    token_url: str,
    port: int,
    callback_path: str,
    scope: str,
    extra_params: dict[str, str],
    open_browser: bool = True,
    timeout_s: int = 300,
    redirect_host: str = "localhost",
    token_extra: Optional[dict[str, str]] = None,
) -> Optional[dict[str, Any]]:
    """Returns the token response. If the callback carried a `client_id`
    (dynamic client registration), it is used for the code exchange and
    returned as tokens["_issued_client_id"]."""
    verifier, challenge = common.make_pkce()
    state = secrets.token_urlsafe(32)
    redirect_uri = f"http://{redirect_host}:{port}{callback_path}"
    params = {
        "response_type": "code",
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "scope": scope,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
        "state": state,
        **extra_params,
    }
    url = f"{authorize_url}?{urllib.parse.urlencode(params, quote_via=urllib.parse.quote)}"

    result: dict[str, str] = {}
    got = threading.Event()

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802 - stdlib name
            parsed = urllib.parse.urlparse(self.path)
            if parsed.path != callback_path:
                self.send_response(404)
                self.end_headers()
                return
            q = {k: v[0] for k, v in urllib.parse.parse_qs(parsed.query).items()}
            result.update(q)
            ok = "code" in q
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            msg = "Login received. You can close this tab and go back to the terminal." if ok else (
                f"Login failed: {html.escape(q.get('error', '?'))} {html.escape(q.get('error_description', ''))}"
            )
            self.wfile.write(f"<!doctype html><title>auth spike</title><p>{msg}</p>".encode())
            got.set()

        def log_message(self, *args: Any) -> None:  # keep codes out of the terminal
            pass

    try:
        server = HTTPServer((common.BIND_HOST, port), Handler)
    except OSError as e:
        report.add(
            "Start localhost callback server",
            "FAIL",
            None,
            f"Port {port} unavailable ({e}). Close Codex (it uses 1455 too) or pick --port; "
            "a different port only works if the OAuth client allows that redirect URI.",
        )
        return None
    threading.Thread(target=server.serve_forever, daemon=True).start()
    report.add("Start localhost callback server", "PASS", None, f"listening on {redirect_uri}")

    print("\nOpen this URL and sign in with your ChatGPT account:\n")
    print(url)
    print()
    if open_browser:
        webbrowser.open(url)
    print(f"Waiting up to {timeout_s // 60} min for the redirect to {redirect_uri} …")
    print("(If the browser ends on an error page instead, paste that page's full URL here and press Enter.)")

    pasted: dict[str, str] = {}

    def read_paste() -> None:
        try:
            line = input().strip()
        except EOFError:
            return
        if line:
            q = urllib.parse.parse_qs(urllib.parse.urlparse(line).query)
            pasted.update({k: v[0] for k, v in q.items()})
            got.set()

    threading.Thread(target=read_paste, daemon=True).start()
    got.wait(timeout_s)
    server.shutdown()
    result = result or pasted

    if not result:
        report.add("Receive authorization code", "FAIL", None, "Timed out with no redirect.")
        return None
    if "error" in result:
        report.add(
            "Receive authorization code",
            "FAIL",
            None,
            f"error={result.get('error')} {result.get('error_description', '')}",
        )
        return None
    if result.get("state") != state:
        report.add("Receive authorization code", "FAIL", None, "state mismatch, refusing the code")
        return None
    common.register_secret(result.get("code"))
    issued = result.get("client_id")
    common.register_id(issued)
    report.add(
        "Receive authorization code",
        "PASS",
        None,
        f"code {mask(result.get('code'))}, scope={result.get('scope', '?')}"
        + (f"\nissued client_id {common.mask_id(issued)}" if issued else ""),
    )
    tokens = common.exchange_code(
        token_url=token_url,
        client_id=issued or client_id,
        code=result["code"],
        redirect_uri=redirect_uri,
        code_verifier=verifier,
        report=report,
        extra=token_extra,
    )
    if tokens is not None and issued:
        tokens["_issued_client_id"] = issued
    return tokens


# ---------------------------------------------------------------------------
# Device code (Codex flavour, not RFC 8628)
# ---------------------------------------------------------------------------


def device_code_login(
    *,
    report: Report,
    client_id: str,
    issuer: str,
    verification_url: str,
    timeout_s: int = 15 * 60,
) -> Optional[dict[str, Any]]:
    """POST usercode -> show code -> poll token -> exchange authorization_code.

    Codex's device flow ends with an ordinary authorization_code + PKCE
    exchange: the poll response hands back the code and the code_verifier
    the server generated.
    """
    r = http("POST", f"{issuer}/api/accounts/deviceauth/usercode", json_body={"client_id": client_id})
    data = r.json() if r.ok else None
    if not data:
        report.add(
            "Request a device user code",
            "FAIL",
            r.status,
            "Is device code login enabled? ChatGPT → Settings → Security → device code login "
            "(workspace accounts: an admin enables it).\n" + r.excerpt(),
        )
        return None
    device_auth_id = data.get("device_auth_id")
    user_code = data.get("user_code") or data.get("usercode")
    try:
        interval = max(1.0, float(data.get("interval", 5)))
    except (TypeError, ValueError):
        interval = 5.0
    common.register_id(device_auth_id)
    verify = data.get("verification_uri_complete") or data.get("verification_uri") or verification_url
    report.add(
        "Request a device user code",
        "PASS" if device_auth_id and user_code else "FAIL",
        r.status,
        f"response fields: {', '.join(sorted(data.keys()))}; poll interval {interval:g} s",
    )
    if not (device_auth_id and user_code):
        return None

    print("\n" + "=" * 60)
    print(f"  1. Open:        {verify}")
    print(f"  2. Enter code:  {user_code}")
    print("  (Alternative page some sources show: https://auth.openai.com/device)")
    print("=" * 60)
    print(f"Polling every {interval:g} s for up to {timeout_s // 60} min. Ctrl-C to stop.\n")

    deadline = time.time() + timeout_s
    poll: Optional[dict[str, Any]] = None
    last_status: Optional[int] = None
    while time.time() < deadline:
        time.sleep(interval)
        r = http(
            "POST",
            f"{issuer}/api/accounts/deviceauth/token",
            json_body={"device_auth_id": device_auth_id, "user_code": user_code},
        )
        if r.status in (403, 404):  # still pending
            if r.status != last_status:
                print(f"  pending (HTTP {r.status}) …")
            last_status = r.status
            continue
        if r.ok:
            poll = r.json()
            if not isinstance(poll, dict):
                report.add("Poll for device authorization", "FAIL", r.status, "2xx but not a JSON object:\n" + r.excerpt())
                return None
            break
        if r.status == 429:
            interval += 5
            continue
        report.add("Poll for device authorization", "FAIL", r.status, r.excerpt())
        return None
    if not poll:
        report.add("Poll for device authorization", "FAIL", None, "Timed out (codes expire after 15 min).")
        return None

    code = poll.get("authorization_code")
    verifier = poll.get("code_verifier")
    common.register_secret(code)
    common.register_secret(verifier)
    report.add(
        "Poll for device authorization",
        "PASS" if code and verifier else "FAIL",
        200,
        f"response fields: {', '.join(sorted(poll.keys()))}",
    )
    if not (code and verifier):
        return None
    return common.exchange_code(
        token_url=f"{issuer}/oauth/token",
        client_id=client_id,
        code=code,
        redirect_uri=f"{issuer}/deviceauth/callback",
        code_verifier=verifier,
        report=report,
    )
