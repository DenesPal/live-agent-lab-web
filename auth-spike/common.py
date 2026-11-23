"""Shared helpers and checks for the auth spike (issue #51).

Standard library only. Every script in this folder obtains one credential
(API key or ChatGPT OAuth token) and then calls `run_checks()`, so all auth
methods are judged by the same tests.

Secrets: every token we see is registered with `register_secret()` and masked
in all output (`redact()`), including HTTP error bodies. Identifiers (account
IDs) are registered with `register_id()` and shown as their length only. No
tokens are written to disk unless you pass `--save PATH`, and that path must
be outside the repo. Each run writes a redacted report to results/.
"""

from __future__ import annotations

import argparse
import base64
import datetime as dt
import hashlib
from http.client import HTTPException  # not `import http`: http() below shadows it
import json
import os
import re
import secrets
import ssl
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Optional

# ---------------------------------------------------------------------------
# Constants (all overridable through environment variables)
# ---------------------------------------------------------------------------

API_BASE = os.environ.get("OPENAI_API_BASE", "https://api.openai.com").rstrip("/")
CHATGPT_BACKEND = os.environ.get(
    "CHATGPT_BACKEND_BASE", "https://chatgpt.com/backend-api/codex"
).rstrip("/")
AUTH_ISSUER = os.environ.get("OPENAI_AUTH_ISSUER", "https://auth.openai.com").rstrip("/")

# Codex CLI's public OAuth client. Using it from anything other than Codex is
# the grey zone described in README.md ("Terms of service").
CODEX_CLIENT_ID = os.environ.get("CODEX_CLIENT_ID", "app_EMoamEEZ73f0CkXaXp7hrann")

# The ChatGPT backend uses `originator` to tell Codex clients apart. Codex CLI
# sends "codex_cli_rs". Override with SPIKE_ORIGINATOR if you prefer not to.
ORIGINATOR = os.environ.get("SPIKE_ORIGINATOR", "codex_cli_rs")
USER_AGENT = os.environ.get("SPIKE_USER_AGENT", "gpt-live-auth-spike/0.1")
# Where the OAuth callback server listens. Inside Docker this must be 0.0.0.0 so a
# published port reaches it; the Dockerfile sets it. Keep 127.0.0.1 on a bare host.
BIND_HOST = os.environ.get("SPIKE_BIND_HOST", "127.0.0.1")

DEFAULT_LIVE_MODEL = os.environ.get("OPENAI_LIVE_MODEL", "gpt-live-1.1")
DEFAULT_REALTIME_MODEL = os.environ.get("OPENAI_REALTIME_MODEL", "gpt-realtime")

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parent
RESULTS_DIR = HERE / "results"

AUTH_CLAIM = "https://api.openai.com/auth"
PROFILE_CLAIM = "https://api.openai.com/profile"

INTERESTING_MODEL = re.compile(r"live|realtime|audio|voice|transcri|tts|whisper|speech", re.I)

# ---------------------------------------------------------------------------
# Secret masking
# ---------------------------------------------------------------------------

_known_secrets: set[str] = set()
_known_ids: set[str] = set()

_SECRET_PATTERNS = [
    re.compile(r"sk-[A-Za-z0-9_\-]{12,}"),  # API keys
    re.compile(r"ek_[A-Za-z0-9_\-]{12,}"),  # ephemeral realtime keys
    re.compile(r"\b(?:rt|ac)[._][A-Za-z0-9_\-.]{12,}"),  # refresh tokens, auth codes
    re.compile(r"eyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]*"),  # JWTs
]


def register_secret(value: Optional[str]) -> None:
    """Remember a secret so `redact()` hides it wherever it appears."""
    if value and len(value) >= 8:
        _known_secrets.add(value)


def register_id(value: Optional[str]) -> None:
    """Remember an identifier (account ID etc.) so `redact()` hides it fully."""
    if value and len(value) >= 6:
        _known_ids.add(value)


def mask_id(value: Optional[str]) -> str:
    """Identifiers show no characters at all, only that they exist."""
    return f"<{len(value)} chars>" if value else "<none>"


def mask(value: Optional[str]) -> str:
    """Show only enough of a secret to recognise it."""
    if not value:
        return "<none>"
    if len(value) <= 16:
        return "*" * len(value)
    return f"{value[:6]}…{value[-4:]} ({len(value)} chars)"


def redact(text: str) -> str:
    """Mask every known secret and anything that looks like a token."""
    if not text:
        return text
    for s in sorted(_known_ids, key=len, reverse=True):
        text = text.replace(s, mask_id(s))
    for s in sorted(_known_secrets, key=len, reverse=True):
        text = text.replace(s, mask(s))
    for pattern in _SECRET_PATTERNS:
        text = pattern.sub(lambda m: mask(m.group(0)), text)
    return text


def mask_email(email: Optional[str]) -> str:
    return "(present)" if email else "(none)"


# ---------------------------------------------------------------------------
# Output
# ---------------------------------------------------------------------------

_COLOURS = {"PASS": "32", "FAIL": "31", "WARN": "33", "INFO": "36", "SKIP": "90"}


def _colour(status: str) -> str:
    if not sys.stdout.isatty() or os.environ.get("NO_COLOR"):
        return f"[{status}]"
    return f"\033[{_COLOURS.get(status, '0')}m[{status}]\033[0m"


@dataclass
class Check:
    name: str
    status: str  # PASS | FAIL | WARN | INFO | SKIP
    http_status: Optional[int] = None
    detail: str = ""


@dataclass
class Report:
    method: str
    started: str = field(default_factory=lambda: dt.datetime.now(dt.timezone.utc).isoformat())
    checks: list[Check] = field(default_factory=list)

    def add(self, name: str, status: str, http_status: Optional[int] = None, detail: str = "") -> None:
        name = redact(name)
        detail = redact(detail.strip())
        check = Check(name, status, http_status, detail)
        self.checks.append(check)
        code = f" HTTP {http_status}" if http_status is not None else ""
        print(f"{_colour(status)} {name}{code}")
        if detail:
            for line in detail.splitlines():
                print(f"       {line}")

    def info(self, name: str, detail: str = "") -> None:
        self.add(name, "INFO", None, detail)

    def finish(self) -> Path:
        print()
        print("=" * 72)
        print(f"Summary for {self.method}")
        print("=" * 72)
        for c in self.checks:
            if c.status == "INFO":
                continue
            code = f"HTTP {c.http_status}" if c.http_status is not None else ""
            print(f"  {c.status:<5} {c.name:<52} {code}")
        RESULTS_DIR.mkdir(exist_ok=True)
        stamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S")
        path = RESULTS_DIR / f"{self.method}-{stamp}.json"
        payload = redact(json.dumps(asdict(self), indent=2, ensure_ascii=False))
        path.write_text(payload + "\n", encoding="utf-8")
        print(f"\nRedacted results written to {path.relative_to(REPO_ROOT)}")
        return path


def section(title: str) -> None:
    print()
    print(f"--- {title} " + "-" * max(0, 66 - len(title)))


# ---------------------------------------------------------------------------
# HTTP (urllib; honours HTTPS_PROXY and SSL_CERT_FILE)
# ---------------------------------------------------------------------------


@dataclass
class HttpResult:
    status: Optional[int]
    headers: dict[str, str]
    body: str
    error: Optional[str] = None

    def json(self) -> Any:
        try:
            return json.loads(self.body)
        except (ValueError, TypeError):
            return None

    @property
    def ok(self) -> bool:
        return self.status is not None and 200 <= self.status < 300

    def excerpt(self, limit: int = 1200) -> str:
        """Error text worth printing: network error, or the (trimmed) body."""
        if self.error:
            return self.error
        body = self.body.strip()
        parsed = self.json()
        if parsed is not None:
            body = json.dumps(parsed, indent=2, ensure_ascii=False)
        # Redact before cutting, so a cut can't leave half a token unmasked.
        body = redact(body)
        if len(body) > limit:
            body = body[:limit] + f"\n… ({len(self.body)} bytes total)"
        # Request IDs and org headers are left out on purpose: they identify the account.
        return body


def _ssl_context() -> ssl.SSLContext:
    ctx = ssl.create_default_context()
    try:  # python.org builds on macOS often lack a CA bundle; certifi helps if present.
        import certifi  # type: ignore

        ctx.load_verify_locations(certifi.where())
    except ImportError:
        pass
    return ctx


_LOOPBACK_HOSTS = {"localhost", "127.0.0.1", "::1"}


def check_url(url: str) -> Optional[str]:
    """Credentials only go over https; plain http only to loopback (local mocks)."""
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme == "https" and parsed.hostname:
        return None
    if parsed.scheme == "http" and parsed.hostname in _LOOPBACK_HOSTS:
        return None
    return f"refused {parsed.scheme or '(no scheme)'}://{parsed.hostname or '?'}: only https, or http to localhost"


def safe_url(url: str) -> str:
    """scheme://host/path only: no user info, query or fragment in output."""
    p = urllib.parse.urlsplit(url)
    host = p.hostname or "?"
    host = f"[{host}]" if ":" in host else host
    port = f":{p.port}" if _port_ok(p) and p.port else ""
    return f"{p.scheme}://{host}{port}{p.path}"


def _port_ok(p: urllib.parse.SplitResult) -> bool:
    try:
        p.port
    except ValueError:
        return False
    return True


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """Never follow redirects: urllib would resend Authorization to the new origin."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):  # type: ignore[no-untyped-def]
        return None


def _opener() -> urllib.request.OpenerDirector:
    return urllib.request.build_opener(_NoRedirect(), urllib.request.HTTPSHandler(context=_ssl_context()))


def http(
    method: str,
    url: str,
    *,
    headers: Optional[dict[str, str]] = None,
    json_body: Any = None,
    form: Optional[dict[str, str]] = None,
    data: Optional[bytes] = None,
    timeout: float = 30,
    max_body: int = 500_000,
) -> HttpResult:
    refused = check_url(url)
    if refused:
        return HttpResult(None, {}, "", error=refused)
    hdrs = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    hdrs.update(headers or {})
    body: Optional[bytes] = data
    if json_body is not None:
        body = json.dumps(json_body).encode("utf-8")
        hdrs.setdefault("Content-Type", "application/json")
    elif form is not None:
        body = urllib.parse.urlencode(form).encode("utf-8")
        hdrs["Content-Type"] = "application/x-www-form-urlencoded"
    req = urllib.request.Request(url, data=body, method=method, headers=hdrs)
    try:
        with _opener().open(req, timeout=timeout) as resp:  # noqa: S310 - scheme checked above
            hdr = dict(resp.headers.items())
            try:
                raw = resp.read(max_body)
            except (OSError, ValueError, HTTPException) as read_err:
                # e.g. an SSE stream cut off mid-way: keep the status, note the cut.
                return HttpResult(resp.status, hdr, "", error=f"HTTP {resp.status}; body cut off ({type(read_err).__name__})")
            return HttpResult(resp.status, hdr, raw.decode("utf-8", "replace"))
    except urllib.error.HTTPError as e:
        # 3xx lands here too, since redirects are not followed.
        hdr = dict(e.headers.items()) if e.headers else {}
        try:
            raw = e.read(max_body) if e.fp else b""
        except (OSError, ValueError, HTTPException) as read_err:
            return HttpResult(e.code, hdr, "", error=f"HTTP {e.code}; body unreadable ({type(read_err).__name__})")
        finally:
            e.close()
        return HttpResult(e.code, hdr, raw.decode("utf-8", "replace"))
    except (urllib.error.URLError, TimeoutError, OSError, ValueError, HTTPException) as e:
        return HttpResult(None, {}, "", error=redact(f"{type(e).__name__}: {e}"))


# ---------------------------------------------------------------------------
# Credentials and JWT helpers
# ---------------------------------------------------------------------------


@dataclass
class Credential:
    label: str
    kind: str  # "api_key" | "chatgpt_oauth" (Codex client) | "chatgpt_plan" (SIWC plan usage)
    token: str
    id_token: Optional[str] = None
    refresh_token: Optional[str] = None
    account_id: Optional[str] = None

    def __post_init__(self) -> None:
        for s in (self.token, self.id_token, self.refresh_token):
            register_secret(s)
        if self.kind in ("chatgpt_oauth", "chatgpt_plan") and not self.account_id:
            self.account_id = account_id_from_tokens(self.id_token, self.token)
        register_id(self.account_id)

    def auth_headers(self) -> dict[str, str]:
        h = {"Authorization": f"Bearer {self.token}"}
        if self.kind == "chatgpt_oauth":
            if self.account_id:
                h["chatgpt-account-id"] = self.account_id
            h["originator"] = ORIGINATOR
        return h


def decode_jwt(token: Optional[str]) -> Optional[dict[str, Any]]:
    """Decode a JWT payload without verifying it (we only read claims)."""
    if not token or token.count(".") != 2:
        return None
    payload = token.split(".")[1]
    payload += "=" * (-len(payload) % 4)
    try:
        claims = json.loads(base64.urlsafe_b64decode(payload.encode("ascii")))
    except (ValueError, UnicodeDecodeError):
        return None
    return claims if isinstance(claims, dict) else None


def account_id_from_tokens(*tokens: Optional[str]) -> Optional[str]:
    for t in tokens:
        auth = (decode_jwt(t) or {}).get(AUTH_CLAIM)
        acct = auth.get("chatgpt_account_id") if isinstance(auth, dict) else None
        if isinstance(acct, str) and acct:
            return acct
    return None


def b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def make_pkce() -> tuple[str, str]:
    verifier = b64url(secrets.token_bytes(64))
    challenge = b64url(hashlib.sha256(verifier.encode("ascii")).digest())
    register_secret(verifier)
    return verifier, challenge


def exchange_code(
    *,
    token_url: str,
    client_id: str,
    code: str,
    redirect_uri: str,
    code_verifier: str,
    report: Report,
    extra: Optional[dict[str, str]] = None,
) -> Optional[dict[str, Any]]:
    """authorization_code grant -> {id_token, access_token, refresh_token}."""
    register_secret(code)
    form = {
        "grant_type": "authorization_code",
        "code": code,
        "redirect_uri": redirect_uri,
        "client_id": client_id,
        "code_verifier": code_verifier,
    }
    form.update(extra or {})
    r = http("POST", token_url, form=form)
    tokens = r.json() if r.ok else None
    if isinstance(tokens, dict):
        for k in ("access_token", "id_token", "refresh_token"):
            if isinstance(tokens.get(k), str):
                register_secret(tokens[k])
    if not valid_token_response(tokens):
        report.add("Exchange authorization code for tokens", "FAIL", r.status, token_error_summary(r))
        return None
    report.add(
        "Exchange authorization code for tokens",
        "PASS",
        r.status,
        "\n".join(
            [
                f"access_token:  {mask(tokens.get('access_token'))}",
                f"id_token:      {mask(tokens.get('id_token'))}",
                f"refresh_token: {mask(tokens.get('refresh_token'))}",
                f"scope:         {tokens.get('scope', '(not returned)')}",
                f"expires_in:    {tokens.get('expires_in', '(not returned)')}",
            ]
        ),
    )
    return tokens


def valid_token_response(tokens: Any) -> bool:
    """A JSON object with a non-empty string access_token; other token fields strings if present."""
    if not isinstance(tokens, dict):
        return False
    if not isinstance(tokens.get("access_token"), str) or not tokens["access_token"]:
        return False
    return all(tokens.get(k) is None or isinstance(tokens.get(k), str) for k in ("id_token", "refresh_token"))


_TOKEN_ERROR_FIELDS = ("error", "error_description", "code", "message", "type")


def token_error_summary(r: HttpResult) -> str:
    """For token endpoints: never the body, only allowlisted error fields, redacted and capped."""
    if r.error:
        return r.error
    data = r.json()
    if isinstance(data, dict) and isinstance(data.get("error"), dict):
        data = {**data["error"], "error": data["error"].get("code") or data["error"].get("type")}
    fields = []
    if isinstance(data, dict):
        for k in _TOKEN_ERROR_FIELDS:
            v = data.get(k)
            if isinstance(v, (str, int)) and v != "":
                fields.append(f"{k}: {redact(str(v))[:300]}")
    if not fields:
        return "(response body withheld: token endpoint, no recognised error fields)"
    return "\n".join(fields)


def write_private_json(path: Path, data: Any) -> None:
    """Write JSON atomically: a temp file next to `path` (mkstemp makes it 0600), then os.replace."""
    fd, tmp = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2)
            f.write("\n")
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def save_tokens(path_str: Optional[str], tokens: dict[str, Any], account_id: Optional[str]) -> None:
    """Optionally save tokens (Codex auth.json shape) outside the repo, mode 0600."""
    if not path_str:
        return
    path = Path(path_str).expanduser().resolve()
    try:
        path.relative_to(REPO_ROOT)
        print(f"Refusing to save tokens inside the repo ({path}). Pick a path outside it.")
        return
    except ValueError:
        pass
    path.parent.mkdir(parents=True, exist_ok=True)
    data = {
        "auth_mode": "chatgpt",
        "tokens": {
            "id_token": tokens.get("id_token"),
            "access_token": tokens.get("access_token"),
            "refresh_token": tokens.get("refresh_token"),
            "account_id": account_id,
        },
        "last_refresh": dt.datetime.now(dt.timezone.utc).isoformat(),
    }
    # Write a 0600 temp file next to it, then swap it in, so a failed write
    # never leaves an existing login half-written.
    write_private_json(path, data)
    print(f"Tokens saved to {path} (mode 0600). Re-check later with 02_codex_cli_login.py --auth-file {path}")


# ---------------------------------------------------------------------------
# Shared command-line options
# ---------------------------------------------------------------------------


def arg_parser(description: str) -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description=description)
    p.add_argument(
        "--live-model",
        action="append",
        dest="live_models",
        help=f"GPT-Live model(s) to try, in order (default: {DEFAULT_LIVE_MODEL}, then gpt-live-1-codex for OAuth tokens)",
    )
    p.add_argument("--realtime-model", default=DEFAULT_REALTIME_MODEL, help="Realtime model for the client-secret check")
    p.add_argument("--sdp-file", help="Use a real SDP offer (e.g. copied from the browser) instead of a generated one")
    p.add_argument(
        "--no-session",
        action="store_true",
        help="Skip the checks that create a live/realtime session (with an API key these bill ~15 s each)",
    )
    p.add_argument("--responses-model", help="Model for the text check (Codex backend for 02-04, /v1/responses for 06; default: first model listed)")
    p.add_argument("--skip-responses", action="store_true", help="Skip the text check (Codex backend for 02-04, /v1/responses for 06)")
    p.add_argument(
        "--extra-live-url",
        action="append",
        default=[],
        help="Additional session URL to POST the live payload to (e.g. one seen in Codex debug logs)",
    )
    p.add_argument(
        "--probe-backend",
        action="store_true",
        help="Also POST the live payload to guessed chatgpt.com backend URLs (undocumented; see README)",
    )
    return p


# ---------------------------------------------------------------------------
# SDP offer
# ---------------------------------------------------------------------------


def _dummy_sdp_offer() -> str:
    """A syntactically valid WebRTC offer (Opus audio + data channel).

    ICE will never connect, which is fine: we only need the server to accept
    the request and answer. If the server rejects it as malformed, pass a real
    browser offer with --sdp-file, or `pip install aiortc` and it is used.
    """
    ufrag = secrets.token_hex(4)
    pwd = secrets.token_hex(12)
    fingerprint = ":".join(f"{b:02X}" for b in secrets.token_bytes(32))
    sess = secrets.randbelow(2**62)
    ssrc = secrets.randbelow(2**31)
    common = [
        "c=IN IP4 0.0.0.0",
        f"a=ice-ufrag:{ufrag}",
        f"a=ice-pwd:{pwd}",
        "a=ice-options:trickle",
        f"a=fingerprint:sha-256 {fingerprint}",
        "a=setup:actpass",
    ]
    lines = [
        "v=0",
        f"o=- {sess} 2 IN IP4 127.0.0.1",
        "s=-",
        "t=0 0",
        "a=group:BUNDLE 0 1",
        "a=msid-semantic: WMS spike",
        "m=audio 9 UDP/TLS/RTP/SAVPF 111",
        *common,
        "a=rtcp:9 IN IP4 0.0.0.0",
        "a=mid:0",
        "a=sendrecv",
        "a=msid:spike track0",
        "a=rtcp-mux",
        "a=rtpmap:111 opus/48000/2",
        "a=fmtp:111 minptime=10;useinbandfec=1",
        f"a=ssrc:{ssrc} cname:spike",
        "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
        *common,
        "a=mid:1",
        "a=sctp-port:5000",
        "a=max-message-size:262144",
    ]
    return "\r\n".join(lines) + "\r\n"


def _aiortc_sdp_offer() -> Optional[str]:
    try:
        import asyncio

        from aiortc import RTCPeerConnection  # type: ignore
    except ImportError:
        return None

    async def make() -> str:
        pc = RTCPeerConnection()
        pc.addTransceiver("audio", direction="sendrecv")
        pc.createDataChannel("oai-events")
        await pc.setLocalDescription(await pc.createOffer())
        sdp = pc.localDescription.sdp
        await pc.close()
        return sdp

    try:
        return asyncio.run(make())
    except Exception as e:  # noqa: BLE001 - optional helper, fall back quietly
        print(f"aiortc offer failed ({e}); using the generated offer instead.")
        return None


def sdp_offer(opts: argparse.Namespace) -> tuple[str, str]:
    if opts.sdp_file:
        return Path(opts.sdp_file).read_text(encoding="utf-8"), f"from {opts.sdp_file}"
    sdp = _aiortc_sdp_offer()
    if sdp:
        return sdp, "generated by aiortc"
    return _dummy_sdp_offer(), "generated (stdlib dummy, ICE will not connect)"


# ---------------------------------------------------------------------------
# The checks
# ---------------------------------------------------------------------------


def check_token_claims(cred: Credential, report: Report) -> None:
    section("Token claims (decoded locally, not verified)")
    any_jwt = False
    for name, tok in (("access_token", cred.token), ("id_token", cred.id_token)):
        claims = decode_jwt(tok)
        if not claims:
            continue
        any_jwt = True
        auth = claims.get(AUTH_CLAIM)
        auth = auth if isinstance(auth, dict) else {}
        profile = claims.get(PROFILE_CLAIM)
        profile = profile if isinstance(profile, dict) else {}
        exp = claims.get("exp")
        exp_txt = "(none)"
        if isinstance(exp, (int, float)):
            try:
                left = int(exp - time.time())
                exp_txt = f"{dt.datetime.fromtimestamp(exp, dt.timezone.utc).isoformat()} ({left // 60} min left)"
            except (OverflowError, OSError, ValueError):
                exp_txt = f"{exp!r} (not a usable timestamp)"
        scopes = claims.get("scp") or claims.get("scope") or "(none)"
        if isinstance(scopes, list):
            scopes = " ".join(scopes)
        lines = [
            f"iss: {claims.get('iss')}",
            f"aud: {claims.get('aud')}",
            f"client_id: {claims.get('client_id', '(none)')}",
            f"scopes: {scopes}",
            f"exp: {exp_txt}",
            f"email: {mask_email(claims.get('email') or profile.get('email'))}",
            f"chatgpt_plan_type: {auth.get('chatgpt_plan_type', '(none)')}",
            f"chatgpt_account_id: {mask_id(auth.get('chatgpt_account_id'))}",
            f"auth claim keys: {', '.join(sorted(auth.keys())) or '(none)'}",
        ]
        orgs = auth.get("organizations")
        if isinstance(orgs, list):
            lines.append(f"organizations: {len(orgs)} (roles: {', '.join(str(o.get('role')) for o in orgs if isinstance(o, dict))})")
        report.info(f"{name} claims", "\n".join(lines))
    if not any_jwt:
        report.info("Token claims", "Not a JWT (normal for API keys).")


def check_api_models(cred: Credential, report: Report, live_models: list[str]) -> list[str]:
    """Returns the model ids, in the order the API listed them."""
    section(f"Public API model list: GET {API_BASE}/v1/models")
    r = http("GET", f"{API_BASE}/v1/models", headers=cred.auth_headers(), max_body=20_000_000)
    data = r.json() if r.ok else None
    items: list[Any] = []
    if isinstance(data, dict) and isinstance(data.get("data"), list):
        items = data["data"]  # API-key shape: {"data": [{"id": ...}]}
    elif isinstance(data, dict) and isinstance(data.get("models"), list):
        # ChatGPT-plan shape: {"models": [{"slug", "display_name", "visibility"}]}
        items = [m for m in data["models"] if not isinstance(m, dict) or m.get("visibility", "list") == "list"]
    if not items:
        report.add("List models on api.openai.com", "WARN" if r.ok else "FAIL", r.status, r.excerpt())
        return []
    listed = [str(m.get("id") or m.get("slug") or "?") if isinstance(m, dict) else str(m) for m in items]
    ids = sorted(listed)
    interesting = [i for i in ids if INTERESTING_MODEL.search(i)]
    present = [m for m in live_models if m in ids]
    report.add(
        "List models on api.openai.com",
        "PASS",
        r.status,
        f"{len(ids)} models. Voice/realtime/audio related:\n  " + ("\n  ".join(interesting) or "(none)")
        + f"\nRequested live model(s) listed: {', '.join(present) or 'none'}"
        + (f"\nAll: {', '.join(ids)}" if len(ids) <= 40 else ""),
    )
    return listed


def check_backend_models(cred: Credential, report: Report) -> list[str]:
    section(f"ChatGPT backend model list: GET {CHATGPT_BACKEND}/models")
    # The Codex catalogue is large (~0.5 MB on 2026-11-23), so allow a big body.
    r = http(
        "GET",
        f"{CHATGPT_BACKEND}/models?client_version=1.0.0",
        headers=cred.auth_headers(),
        max_body=20_000_000,
    )
    data = r.json() if r.ok else None
    if data is None:
        # A 2xx with an unreadable body still means the token was accepted.
        status = "WARN" if r.ok else "FAIL"
        report.add("List models on the ChatGPT (Codex) backend", status, r.status, r.excerpt())
        return []
    items = data.get("models") if isinstance(data, dict) else data
    slugs: list[str] = []
    if isinstance(items, list):
        for m in items:
            if isinstance(m, dict):
                slugs.append(str(m.get("slug") or m.get("id") or m.get("name") or "?"))
            else:
                slugs.append(str(m))
    interesting = [s for s in slugs if INTERESTING_MODEL.search(s)]
    report.add(
        "List models on the ChatGPT (Codex) backend",
        "PASS",
        r.status,
        f"{len(slugs)} models: {', '.join(slugs) or '(shape not recognised, see results JSON)'}\n"
        f"Voice/realtime related: {', '.join(interesting) or 'none'}",
    )
    if not slugs:
        report.info("Backend models raw", r.excerpt(2000))
    return slugs


def check_backend_responses(cred: Credential, report: Report, model: str) -> None:
    """Control check: the known-good subscription text path."""
    section(f"ChatGPT backend text control: POST {CHATGPT_BACKEND}/responses ({model})")
    headers = cred.auth_headers()
    headers.update(
        {
            "OpenAI-Beta": "responses=experimental",
            "Accept": "text/event-stream",
            "session_id": str(uuid.uuid4()),
        }
    )
    _responses_call(report, "Text response via ChatGPT backend (subscription control)", f"{CHATGPT_BACKEND}/responses", headers, model)


def check_plan_responses(cred: Credential, report: Report, model: str) -> None:
    """The documented plan-usage path: public /v1/responses, store false, stream true."""
    section(f"Responses API on the ChatGPT plan: POST {API_BASE}/v1/responses ({model})")
    headers = cred.auth_headers()
    headers["Accept"] = "text/event-stream"
    _responses_call(report, "Text response via /v1/responses on the ChatGPT plan", f"{API_BASE}/v1/responses", headers, model)


def _responses_call(report: Report, name: str, url: str, headers: dict[str, str], model: str) -> None:
    body = {
        "model": model,
        "instructions": "You are a connectivity test. Reply with the single word OK.",
        "input": [{"type": "message", "role": "user", "content": [{"type": "input_text", "text": "Say OK."}]}],
        "stream": True,
        "store": False,
    }
    r = http("POST", url, headers=headers, json_body=body, timeout=90)
    if not r.ok:
        report.add(name, "FAIL", r.status, r.excerpt())
        return
    events = _sse_events(r.body)
    types = [e.get("type") if isinstance(e.get("type"), str) else "" for e in events]
    text = "".join(str(e.get("delta", "")) for e, t in zip(events, types) if t == "response.output_text.delta")
    terminal = next((t for t in reversed(types) if t in _TERMINAL_EVENTS), None)
    if terminal == "response.completed":
        report.add(name, "PASS", r.status, f"model said: {text[:80]!r}")
    elif terminal:
        report.add(name, "FAIL", r.status, f"stream ended with {terminal}:\n" + redact(r.body)[-1200:])
    else:
        cut = f" ({r.error})" if r.error else ""
        report.add(name, "WARN", r.status, f"stream ended without a terminal event{cut}; model said: {text[:80]!r}")


_TERMINAL_EVENTS = {"response.completed", "response.failed", "response.incomplete", "error"}


def _sse_events(body: str) -> list[dict[str, Any]]:
    """The JSON `data:` payloads of a server-sent event stream, in order."""
    events: list[dict[str, Any]] = []
    for line in body.splitlines():
        if not line.startswith("data:"):
            continue
        try:
            payload = json.loads(line[5:].strip())
        except ValueError:
            continue
        if isinstance(payload, dict):
            events.append(payload)
    return events


def check_realtime_client_secret(cred: Credential, report: Report, opts: argparse.Namespace, sdp: str) -> None:
    section(f"Realtime ephemeral key: POST {API_BASE}/v1/realtime/client_secrets ({opts.realtime_model})")
    r = http(
        "POST",
        f"{API_BASE}/v1/realtime/client_secrets",
        headers=cred.auth_headers(),
        json_body={"session": {"type": "realtime", "model": opts.realtime_model}},
    )
    data = r.json() if r.ok else None
    data = data if isinstance(data, dict) else {}
    nested = data.get("client_secret")
    value = data.get("value") or (nested.get("value") if isinstance(nested, dict) else None)
    if not isinstance(value, str) or not value:
        report.add("Mint a Realtime client secret", "FAIL", r.status, r.excerpt())
        return
    register_secret(value)
    report.add(
        "Mint a Realtime client secret",
        "PASS",
        r.status,
        f"ephemeral key {mask(value)}. Minting alone is not proof: a community test saw this succeed "
        "with an OAuth token and the key then fail on connect. The next check uses it.",
    )
    if opts.no_session:
        report.add("Open a Realtime WebRTC call with that key", "SKIP", None, "--no-session")
        return
    r = http(
        "POST",
        f"{API_BASE}/v1/realtime/calls",
        headers={"Authorization": f"Bearer {value}", "Content-Type": "application/sdp", "Accept": "application/sdp"},
        data=sdp.encode("utf-8"),
    )
    if r.ok and "v=0" in r.body:
        report.add("Open a Realtime WebRTC call with that key", "PASS", r.status, f"answer SDP received ({len(r.body)} bytes)")
    else:
        report.add("Open a Realtime WebRTC call with that key", _classify(r.status), r.status, _explain(r))


def _classify(status: Optional[int]) -> str:
    # 400 means the request got past auth into validation, so it is not a clear fail.
    return "WARN" if status in (400, 422) else "FAIL"


def _explain(r: HttpResult) -> str:
    hint = {
        400: "Got past auth into request validation. Likely the SDP or payload; retry with --sdp-file.",
        401: "Authentication rejected.",
        403: "Authenticated but not allowed (scope, plan or region).",
        404: "Endpoint or model not found for this credential.",
        429: "Rate limit or no credit (look for insufficient_quota / credit_balance_exhausted).",
        500: "Server error. Community reports show OAuth tokens on realtime endpoints ending here.",
    }.get(r.status or 0, "")
    return (hint + "\n" if hint else "") + r.excerpt()


def check_live_sessions(cred: Credential, report: Report, opts: argparse.Namespace, sdp: str) -> None:
    models = opts.live_models or [DEFAULT_LIVE_MODEL] + (["gpt-live-1-codex"] if cred.kind == "chatgpt_oauth" else [])
    urls = [(f"{API_BASE}/v1/live/sessions", "documented")]
    for u in opts.extra_live_url:
        refused = check_url(u)
        if refused:
            report.add(f"Extra live URL {safe_url(u)}", "SKIP", None, refused)
        else:
            urls.append((u, "from --extra-live-url"))
    if opts.probe_backend and cred.kind == "chatgpt_oauth":
        urls += [
            (f"{CHATGPT_BACKEND}/live/sessions", "GUESS"),
            (CHATGPT_BACKEND.rsplit("/codex", 1)[0] + "/live/sessions", "GUESS"),
        ]
    for url, origin in urls:
        for model in models:
            name = f"Create GPT-Live session [{origin}] {model}"
            section(f"{name}: POST {safe_url(url)}")
            if opts.no_session:
                report.add(name, "SKIP", None, "--no-session")
                continue
            body = {
                "session": {"model": model, "instructions": "Auth spike test session. Stay silent."},
                "transport": {"type": "webrtc", "sdp": sdp},
            }
            r = http("POST", url, headers=cred.auth_headers(), json_body=body, timeout=45)
            data = r.json() if r.ok else None
            session = data.get("session") if isinstance(data, dict) else None
            transport = data.get("transport") if isinstance(data, dict) else None
            has_id = isinstance(session, dict) and bool(session.get("id"))
            answer = transport.get("sdp") if isinstance(transport, dict) else None
            answer = answer if isinstance(answer, str) else ""
            if r.ok and (has_id or "v=0" in answer):
                report.add(
                    name,
                    "PASS",
                    r.status,
                    f"session created (id {'returned' if has_id else 'missing'}, not recorded); answer SDP {len(answer)} bytes. The session was never connected "
                    "and will time out on its own (with an API key, expect an initialization charge of about 15 s).",
                )
                break  # one passing model per URL is enough
            if r.ok:
                report.add(name, "WARN", r.status, "2xx without a session id or answer SDP, so creation is not confirmed:\n" + r.excerpt())
                continue
            report.add(name, _classify(r.status), r.status, _explain(r))


def run_checks(cred: Credential, report: Report, opts: argparse.Namespace) -> None:
    print()
    print("#" * 72)
    print(f"# Checks for: {cred.label}  ({cred.kind}, token {mask(cred.token)})")
    print("#" * 72)
    report.info(f"Credential under test: {cred.label}", f"kind={cred.kind} token={mask(cred.token)}")
    if opts.no_session:
        sdp = ""  # nothing will be sent, so don't read --sdp-file
    else:
        sdp, sdp_origin = sdp_offer(opts)
        report.info("SDP offer", sdp_origin)

    check_token_claims(cred, report)
    listed = check_api_models(cred, report, opts.live_models or [DEFAULT_LIVE_MODEL])
    if cred.kind == "chatgpt_plan" and not opts.skip_responses:
        check_plan_responses(cred, report, opts.responses_model or (listed[0] if listed else "gpt-6.2-sol"))
    if cred.kind == "chatgpt_oauth":
        slugs = check_backend_models(cred, report)
        if not opts.skip_responses:
            check_backend_responses(cred, report, opts.responses_model or (slugs[0] if slugs else "gpt-6.2-sol"))
    check_realtime_client_secret(cred, report, opts, sdp)
    check_live_sessions(cred, report, opts, sdp)


def try_api_key_exchange(tokens: dict[str, Any], client_id: str, report: Report) -> Optional[Credential]:
    """Older Codex builds turned the id_token into a platform API key this way.

    The resulting key bills the linked API organisation, not the ChatGPT plan,
    so a PASS here does not mean "free"; it shows what the login can reach.
    """
    section(f"Token exchange id_token -> API key: POST {AUTH_ISSUER}/oauth/token")
    id_token = tokens.get("id_token")
    if not isinstance(id_token, str) or not id_token:
        report.add("Exchange id_token for an API key", "SKIP", None, "no id_token")
        return None
    r = http(
        "POST",
        f"{AUTH_ISSUER}/oauth/token",
        form={
            "grant_type": "urn:ietf:params:oauth:grant-type:token-exchange",
            "client_id": client_id,
            "requested_token": "openai-api-key",
            "subject_token": id_token,
            "subject_token_type": "urn:ietf:params:oauth:token-type:id_token",
        },
    )
    data = r.json() if r.ok else None
    key = data.get("access_token") if isinstance(data, dict) else None
    if not isinstance(key, str) or not key:
        report.add("Exchange id_token for an API key", "FAIL", r.status, token_error_summary(r))
        return None
    register_secret(key)
    report.add(
        "Exchange id_token for an API key",
        "PASS",
        r.status,
        f"got {mask(key)}. This is an API-platform key: usage bills the API org, not the subscription.",
    )
    return Credential("API key from token exchange", "api_key", key)


def run_oauth_checks(tokens: dict[str, Any], client_id: str, report: Report, opts: argparse.Namespace, label: str) -> None:
    def text(key: str) -> Optional[str]:
        v = tokens.get(key)
        return v if isinstance(v, str) and v else None

    cred = Credential(
        label,
        "chatgpt_oauth",
        tokens["access_token"],
        id_token=text("id_token"),
        refresh_token=text("refresh_token"),
        account_id=text("account_id"),
    )
    run_checks(cred, report, opts)
    exchanged = try_api_key_exchange(tokens, client_id, report)
    if exchanged:
        run_checks(exchanged, report, opts)


def interrupted() -> None:
    print("\nInterrupted.")
    sys.exit(130)
