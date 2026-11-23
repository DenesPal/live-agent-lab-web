"""The two interactive ChatGPT login flows (browser PKCE and device code).

Used by 03, 04, 05 and 06. Constants for the Codex client come from community
reimplementations of the Codex CLI login and from the Codex source; see the
README's sources. Every value can be overridden from the command line.
"""

from __future__ import annotations

import html
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import secrets
import threading
import time
import urllib.parse
import webbrowser
from typing import Any, Callable, Optional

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
    expected_client_id: Optional[str] = None,
    on_client_id: Optional[Callable[[str], None]] = None,
) -> Optional[dict[str, Any]]:
    """Returns the token response. If the callback carried a `client_id`
    (dynamic client registration), it is used for the code exchange and
    returned as tokens["_issued_client_id"]. With `expected_client_id` (a
    returning sign-in), a different issued ID stops the login before the
    exchange. `on_client_id` gets an accepted issued ID before the exchange,
    so it can be saved even if the exchange then fails."""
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
    lock = threading.Lock()

    def accept(q: dict[str, str], pasted: bool = False) -> str:
        """Take a callback only if it belongs to this attempt and is complete.
        Returns "ok", "error" (matching OAuth error) or a reason it was ignored.
        A pasted error page often has no state; it ends the attempt as a
        failure (never a code exchange), so its error still gets recorded."""
        if pasted and "error" in q and "state" not in q:
            with lock:
                if not got.is_set():
                    result.update({k: v for k, v in q.items() if k in ("error", "error_description")})
                    got.set()
            return "error"
        if "state" not in q:
            return "ignored: it has no state parameter"
        if q.get("state") != state:
            return "ignored: its state belongs to a different login attempt (an older tab?)"
        if "error" in q:
            kind = "error"
        elif q.get("code"):
            kind = "ok"
        else:
            return "ignored: neither a code nor an error"
        with lock:
            if not got.is_set():
                result.update(q)
                got.set()
        return kind

    class Handler(BaseHTTPRequestHandler):
        timeout = 10  # an idle pre-opened browser connection can't hold the server

        def do_GET(self) -> None:  # noqa: N802 - stdlib name
            parsed = urllib.parse.urlparse(self.path)
            if parsed.path != callback_path:
                self.send_response(404)
                self.end_headers()
                return
            q = {k: v[0] for k, v in urllib.parse.parse_qs(parsed.query).items()}
            outcome = accept(q)
            self.send_response(200 if outcome in ("ok", "error") else 400)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            if outcome == "ok":
                msg = "Login received. You can close this tab and go back to the terminal."
            elif outcome == "error":
                msg = f"Login failed: {html.escape(q.get('error', '?'))} {html.escape(q.get('error_description', ''))}"
            else:
                msg = html.escape(f"Callback {outcome}. The terminal is still waiting.")
            self.wfile.write(f"<!doctype html><title>auth spike</title><p>{msg}</p>".encode())

        def log_message(self, *args: Any) -> None:  # keep codes out of the terminal
            pass

    try:
        server = ThreadingHTTPServer((common.BIND_HOST, port), Handler)
    except OSError as e:
        report.add(
            "Start localhost callback server",
            "FAIL",
            None,
            f"Port {port} unavailable ({e}). Close Codex (it uses 1455 too) or pick --port; "
            "a different port only works if the OAuth client allows that redirect URI.",
        )
        return None
    server.daemon_threads = True
    server.block_on_close = False  # don't wait for idle handler threads on close
    threading.Thread(target=server.serve_forever, daemon=True).start()
    report.add("Start localhost callback server", "PASS", None, f"listening on {redirect_uri}")

    print("\nOpen this URL and sign in with your ChatGPT account:\n")
    print(url)
    print()
    if open_browser:
        webbrowser.open(url)
    print(f"Waiting up to {timeout_s // 60} min for the redirect to {redirect_uri} …")
    print("(If the browser ends on an error page instead, paste that page's full URL here and press Enter.)")

    def read_paste() -> None:
        while not got.is_set():
            try:
                line = input().strip()
            except EOFError:
                return
            if not line:
                continue
            q = {k: v[0] for k, v in urllib.parse.parse_qs(urllib.parse.urlparse(line).query).items()}
            outcome = accept(q, pasted=True)
            if outcome not in ("ok", "error"):
                print(f"Pasted URL {outcome}. Paste the redirect or error page URL from this attempt.")

    threading.Thread(target=read_paste, daemon=True).start()
    got.wait(timeout_s)
    server.shutdown()
    server.server_close()

    if not got.is_set():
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
    common.register_secret(result.get("code"))
    issued = result.get("client_id")
    common.register_id(issued)
    if issued and expected_client_id and issued != expected_client_id:
        report.add(
            "Receive authorization code",
            "FAIL",
            None,
            "the redirect returned a different client_id than the saved one; code not exchanged",
        )
        return None
    if issued and on_client_id:
        on_client_id(issued)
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
    if not isinstance(data, dict) or not data:
        report.add(
            "Request a device user code",
            "FAIL",
            r.status,
            "Is device code login enabled? ChatGPT → Settings → Security → device code login "
            "(workspace accounts: an admin enables it).\n" + r.excerpt(),
        )
        return None
    def text(v: Any) -> Optional[str]:
        return v if isinstance(v, str) and v else None

    device_auth_id = text(data.get("device_auth_id"))
    user_code = text(data.get("user_code")) or text(data.get("usercode"))
    try:
        interval = max(1.0, float(data.get("interval", 5)))
    except (TypeError, ValueError):
        interval = 5.0
    common.register_id(device_auth_id)
    verify = text(data.get("verification_uri_complete")) or text(data.get("verification_uri")) or verification_url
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

    deadline = time.monotonic() + timeout_s
    poll: Optional[dict[str, Any]] = None
    last_status: Optional[int] = None
    while True:
        remaining = deadline - time.monotonic()
        if remaining < 1:
            break
        time.sleep(min(interval, remaining))
        remaining = deadline - time.monotonic()
        if remaining < 1:  # too little left for a meaningful request
            break
        r = http(
            "POST",
            f"{issuer}/api/accounts/deviceauth/token",
            json_body={"device_auth_id": device_auth_id, "user_code": user_code},
            timeout=min(30.0, remaining),
        )
        if r.status in (403, 404):  # still pending
            if r.status != last_status:
                print(f"  pending (HTTP {r.status}) …")
            last_status = r.status
            continue
        if r.ok:
            poll = r.json()
            if not isinstance(poll, dict):
                # This endpoint hands out a code and verifier, so its body is never printed.
                report.add("Poll for device authorization", "FAIL", r.status, "2xx but not a JSON object")
                return None
            break
        if r.status == 429:
            interval += 5
            continue
        report.add("Poll for device authorization", "FAIL", r.status, common.token_error_summary(r))
        return None
    if poll is None:
        report.add("Poll for device authorization", "FAIL", None, "Timed out (codes expire after 15 min).")
        return None

    code = text(poll.get("authorization_code"))
    verifier = text(poll.get("code_verifier"))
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
