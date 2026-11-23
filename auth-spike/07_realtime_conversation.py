#!/usr/bin/env python3
"""Does the Realtime API really talk? A short spoken exchange over WebSocket.

06 showed that the Realtime API mints a client secret and answers an SDP
offer for a ChatGPT-plan token, but no audio ever flowed. This script holds
an actual conversation, without a microphone:

  1. Typed turn: sends a text message and asks for a spoken answer.
  2. Spoken turn (if auth-spike/input.wav or results/input.wav exists, or
     --input names a WAV): streams that recording as the user's audio and asks for a spoken answer.

Each answer's audio is saved as a WAV in results/ (listen to it), with its
transcript in the report. The report also shows usage, rate limits and any
hint of who pays (for example whether the server names an API organization).

It runs the exchange twice by default: once with a Realtime client secret
minted from the token (what a browser would use) and once with the token
itself. Credential: the ChatGPT plan token from the same sign-in as 06
(siwc.py), or with --credential api-key the key in $OPENAI_API_KEY as the
control.

Needs the `websockets` package (in the Docker image; `pip install websockets`).
The input WAV should be 24 kHz mono 16-bit PCM; other rates and stereo are
converted, other sample widths are refused. Every reply bills a few seconds
of audio on whatever the credential is tied to.
"""

from __future__ import annotations

import argparse
import base64
import datetime as dt
import json
import time
import urllib.parse
import wave
from array import array
from pathlib import Path
from typing import Any, Optional

import common
import siwc

RATE = 24_000  # Realtime pcm16 is 24 kHz mono
DEFAULT_PROMPT = "This is a connection test. In one short sentence, say hello and tell me which model you are."
INSTRUCTIONS = "You are a connectivity test. Answer briefly, in English, in one or two sentences."
# Server events we act on, in both the GA and the older beta naming.
AUDIO_DELTA = {"response.output_audio.delta", "response.audio.delta"}
TRANSCRIPT_DELTA = {"response.output_audio_transcript.delta", "response.audio_transcript.delta", "response.output_text.delta"}
# Response headers worth showing by value; anything naming an org or project is shown masked.
SHOWN_HEADERS = ("openai-processing-ms", "openai-version", "x-ratelimit-limit-requests", "x-ratelimit-remaining-requests")
IDENTIFYING_HEADERS = ("openai-organization", "openai-project", "x-request-id", "cf-ray", "set-cookie")


def ws_url(model: str) -> Optional[str]:
    base = urllib.parse.urlsplit(common.API_BASE)
    scheme = {"https": "wss", "http": "ws"}.get(base.scheme)
    if not scheme:
        return None
    url = f"{scheme}://{base.netloc}/v1/realtime?model={urllib.parse.quote(model)}"
    # Same rule as common.http(): encrypted, or plain only to loopback (local mocks).
    check = common.check_url(url.replace("wss://", "https://", 1).replace("ws://", "http://", 1))
    return None if check else url


def load_wav(path: Path) -> tuple[Optional[bytes], str]:
    """24 kHz mono pcm16 bytes, converting rate and channels if needed."""
    try:
        with wave.open(str(path), "rb") as w:
            channels, width, rate, frames = w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getnframes()
            raw = w.readframes(min(frames, rate * 30))  # at most 30 s
    except (OSError, EOFError, wave.Error) as e:
        return None, f"can't read {path.name} ({type(e).__name__}); record it with the ffmpeg command in README.md"
    if width != 2:
        return None, f"{path.name} is {8 * width}-bit; it must be 16-bit PCM (ffmpeg: -c:a pcm_s16le)"
    samples = array("h")
    samples.frombytes(raw)
    if channels > 1:
        samples = array("h", (sum(samples[i : i + channels]) // channels for i in range(0, len(samples), channels)))
    if len(samples) < rate // 10:
        return None, f"{path.name} holds under 0.1 s of audio; the API needs at least 100 ms"
    note = f"{path.name}: {len(samples) / rate:.1f} s, {rate} Hz, {channels} channel(s)"
    if rate != RATE:
        n = int(len(samples) * RATE / rate)
        step = rate / RATE
        out = array("h")
        for i in range(n):
            pos = i * step
            j = int(pos)
            k = min(j + 1, len(samples) - 1)
            frac = pos - j
            out.append(int(samples[j] * (1 - frac) + samples[k] * frac))
        samples = out
        note += f", resampled to {RATE} Hz"
    return samples.tobytes(), note


def save_wav(pcm: bytes, label: str) -> Path:
    common.RESULTS_DIR.mkdir(exist_ok=True)
    stamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    path = common.RESULTS_DIR / f"07_realtime-{stamp}-{label}.wav"
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(pcm)
    return path


class Turn:
    """What came back for one response.create."""

    def __init__(self) -> None:
        self.audio = bytearray()
        self.transcript: list[str] = []
        self.done: Optional[dict[str, Any]] = None
        self.errors: list[str] = []
        self.rate_limits: list[str] = []
        self.event_counts: dict[str, int] = {}


def collect(ws: Any, turn: Turn, deadline: float) -> None:
    """Read server events until response.done, an error, or the deadline."""
    from websockets.exceptions import ConnectionClosed

    while True:
        left = deadline - time.monotonic()
        if left <= 0:
            turn.errors.append("timed out waiting for response.done")
            return
        try:
            raw = ws.recv(timeout=left)
        except TimeoutError:
            turn.errors.append("timed out waiting for response.done")
            return
        except ConnectionClosed as e:
            turn.errors.append(f"server closed the connection ({e.rcvd.code if e.rcvd else '?'} {e.rcvd.reason if e.rcvd else ''})")
            return
        try:
            event = json.loads(raw)
        except ValueError:
            continue
        if not isinstance(event, dict):
            continue
        kind = event.get("type") if isinstance(event.get("type"), str) else "?"
        turn.event_counts[kind] = turn.event_counts.get(kind, 0) + 1
        if kind in AUDIO_DELTA and isinstance(event.get("delta"), str):
            try:
                turn.audio += base64.b64decode(event["delta"])
            except ValueError:
                pass
        elif kind in TRANSCRIPT_DELTA and isinstance(event.get("delta"), str):
            turn.transcript.append(event["delta"])
        elif kind == "rate_limits.updated" and isinstance(event.get("rate_limits"), list):
            turn.rate_limits = [
                ", ".join(f"{k}={v}" for k, v in rl.items() if k in ("name", "limit", "remaining", "reset_seconds"))
                for rl in event["rate_limits"]
                if isinstance(rl, dict)
            ]
        elif kind == "error":
            err = event.get("error") if isinstance(event.get("error"), dict) else event
            turn.errors.append(json.dumps({k: err.get(k) for k in ("type", "code", "message", "param") if k in err}))
            return
        elif kind == "response.done":
            turn.done = event.get("response") if isinstance(event.get("response"), dict) else {}
            return


def _wait_for(ws: Any, turn: Turn, kind: str, deadline: float) -> None:
    """Read events until `kind` arrives; an error event or the deadline goes into turn.errors."""
    from websockets.exceptions import ConnectionClosed

    while True:
        left = deadline - time.monotonic()
        if left <= 0:
            turn.errors.append(f"timed out waiting for {kind}")
            return
        try:
            event = json.loads(ws.recv(timeout=left))
        except TimeoutError:
            turn.errors.append(f"timed out waiting for {kind}")
            return
        except ConnectionClosed as e:
            turn.errors.append(f"server closed the connection ({e.rcvd.code if e.rcvd else '?'})")
            return
        except ValueError:
            continue
        if not isinstance(event, dict):
            continue
        if event.get("type") == kind:
            return
        if event.get("type") == "error":
            err = event.get("error") if isinstance(event.get("error"), dict) else event
            turn.errors.append(json.dumps({k: err.get(k) for k in ("type", "code", "message", "param") if k in err}))
            return


def grade(report: common.Report, name: str, turn: Turn, label: str) -> None:
    status = (turn.done or {}).get("status")
    usage = (turn.done or {}).get("usage")
    lines = [f"transcript: {''.join(turn.transcript)[:300]!r}"]
    if turn.audio:
        path = save_wav(bytes(turn.audio), label)
        lines.append(f"audio: {len(turn.audio) / 2 / RATE:.1f} s saved to {path.relative_to(common.REPO_ROOT)}")
    else:
        lines.append("audio: none")
    lines.append(f"response status: {status or '(no response.done)'}")
    details = (turn.done or {}).get("status_details")
    if details:
        lines.append(f"status details: {json.dumps(details)[:400]}")
    if isinstance(usage, dict):
        lines.append(f"usage: {json.dumps(usage)[:600]}")
    if turn.rate_limits:
        lines.append("rate limits: " + " | ".join(turn.rate_limits))
    lines += [f"error: {e}" for e in turn.errors]
    lines.append("events: " + ", ".join(f"{k}×{v}" for k, v in sorted(turn.event_counts.items())))
    if turn.audio and status == "completed" and not turn.errors:
        verdict = "PASS"
    elif turn.errors or status in ("failed", "cancelled"):
        verdict = "FAIL"
    else:
        verdict = "WARN"
    report.add(name, verdict, None, "\n".join(lines))


def handshake_hints(ws: Any) -> str:
    """Which response headers came back, without identifying values."""
    try:
        headers = ws.response.headers
    except AttributeError:
        return "(no handshake headers available)"
    names = sorted({k.lower() for k in headers.keys()})
    parts = [f"header names: {', '.join(names)}"]
    for h in SHOWN_HEADERS:
        if h in names:
            parts.append(f"{h}: {headers.get(h)}")
    for h in IDENTIFYING_HEADERS:
        if h in names:
            parts.append(f"{h}: (present, not recorded)")
    return "\n".join(parts)


def conversation(report: common.Report, bearer: str, label: str, opts: argparse.Namespace, wav: Optional[bytes]) -> None:
    from websockets.exceptions import InvalidStatus, WebSocketException
    from websockets.sync.client import connect

    url = ws_url(opts.model)
    if not url:
        report.add(f"[{label}] Connect", "FAIL", None, f"refused {common.API_BASE}: only https (wss), or http to localhost")
        return
    common.section(f"[{label}] Realtime WebSocket: {url}")
    try:
        ws = connect(
            url,
            additional_headers={"Authorization": f"Bearer {bearer}"},
            user_agent_header=common.USER_AGENT,
            ssl=common._ssl_context() if url.startswith("wss://") else None,
            open_timeout=20,
            max_size=16 * 1024 * 1024,
        )
    except InvalidStatus as e:
        body = e.response.body.decode("utf-8", "replace") if e.response.body else ""
        result = common.HttpResult(e.response.status_code, {}, body)
        report.add(f"[{label}] Connect", "FAIL", e.response.status_code, result.excerpt())
        return
    except (WebSocketException, OSError, TimeoutError) as e:
        report.add(f"[{label}] Connect", "FAIL", None, common.redact(f"{type(e).__name__}: {e}"))
        return

    with ws:
        try:
            talk(report, ws, label, opts, wav)
        except WebSocketException as e:
            # e.g. the server closed the socket and a later send failed
            report.add(f"[{label}] Connection", "FAIL", None, common.redact(f"{type(e).__name__}: {e}"))


def talk(report: common.Report, ws: Any, label: str, opts: argparse.Namespace, wav: Optional[bytes]) -> None:
    """Session setup, the typed turn, then the spoken turn, on an open socket."""
    from websockets.exceptions import ConnectionClosed, WebSocketException
    report.add(f"[{label}] Connect", "PASS", 101, handshake_hints(ws))
    deadline = time.monotonic() + 20
    session: dict[str, Any] = {}
    while time.monotonic() < deadline:
        try:
            raw = ws.recv(timeout=max(0.1, deadline - time.monotonic()))
        except (TimeoutError, WebSocketException):
            break
        try:
            event = json.loads(raw)
        except ValueError:
            continue
        if isinstance(event, dict) and event.get("type") in ("session.created", "error"):
            session = event
            break
    if session.get("type") != "session.created":
        report.add(f"[{label}] Session created", "FAIL", None, common.redact(json.dumps(session))[:800] if session else "no session.created")
        return
    s = session.get("session") if isinstance(session.get("session"), dict) else {}
    common.register_id(s.get("id") if isinstance(s.get("id"), str) else None)
    report.add(
        f"[{label}] Session created",
        "PASS",
        None,
        f"model: {s.get('model')}\nsession fields: {', '.join(sorted(s.keys()))}",
    )

    ws.send(
        json.dumps(
            {
                "type": "session.update",
                "session": {
                    "type": "realtime",
                    "instructions": INSTRUCTIONS,
                    "output_modalities": ["audio"],
                    "audio": {
                        "input": {"format": {"type": "audio/pcm", "rate": RATE}, "turn_detection": None},
                        "output": {"format": {"type": "audio/pcm", "rate": RATE}, "voice": opts.voice},
                    },
                },
            }
        )
    )
    setup = Turn()
    _wait_for(ws, setup, "session.updated", time.monotonic() + 20)
    if setup.errors:
        report.add(f"[{label}] Configure the session (audio out, no VAD)", "FAIL", None, "\n".join(setup.errors))
        return
    report.add(f"[{label}] Configure the session (audio out, no VAD)", "PASS")

    # Turn 1: typed message, spoken answer.
    ws.send(
        json.dumps(
            {
                "type": "conversation.item.create",
                "item": {"type": "message", "role": "user", "content": [{"type": "input_text", "text": opts.prompt}]},
            }
        )
    )
    ws.send(json.dumps({"type": "response.create"}))
    turn = Turn()
    collect(ws, turn, time.monotonic() + opts.timeout)
    grade(report, f"[{label}] Typed message, spoken answer", turn, f"{label}-typed")

    # Turn 2: recorded voice, spoken answer.
    if not wav:
        report.add(f"[{label}] Spoken message, spoken answer", "SKIP", None, f"no usable {Path(opts.input_wav).name}")
        return
    if any(e.startswith("server closed") for e in turn.errors):
        report.add(f"[{label}] Spoken message, spoken answer", "SKIP", None, "the server closed the connection in the typed turn")
        return
    if turn.done is None:
        # Its late audio or response.done would be counted for the spoken turn.
        report.add(f"[{label}] Spoken message, spoken answer", "SKIP", None, "the typed turn never got response.done")
        return
    chunk = RATE * 2 // 2  # 0.5 s of pcm16
    try:
        for i in range(0, len(wav), chunk):
            ws.send(json.dumps({"type": "input_audio_buffer.append", "audio": base64.b64encode(wav[i : i + chunk]).decode()}))
        ws.send(json.dumps({"type": "input_audio_buffer.commit"}))
        ws.send(json.dumps({"type": "response.create"}))
    except ConnectionClosed as e:
        # The server may hang up right after a failed typed turn.
        code = f"{e.rcvd.code} {e.rcvd.reason}".strip() if e.rcvd else "no close frame"
        report.add(f"[{label}] Spoken message, spoken answer", "SKIP", None, f"the server closed the connection after the typed turn ({code})")
        return
    turn = Turn()
    collect(ws, turn, time.monotonic() + opts.timeout)
    grade(report, f"[{label}] Spoken message, spoken answer", turn, f"{label}-spoken")

def mint_client_secret(report: common.Report, cred: common.Credential, opts: argparse.Namespace) -> Optional[str]:
    common.section(f"Realtime client secret: POST {common.API_BASE}/v1/realtime/client_secrets")
    r = common.http(
        "POST",
        f"{common.API_BASE}/v1/realtime/client_secrets",
        headers=cred.auth_headers(),
        json_body={"session": {"type": "realtime", "model": opts.model}},
    )
    data = r.json() if r.ok else None
    data = data if isinstance(data, dict) else {}
    nested = data.get("client_secret")
    value = data.get("value") or (nested.get("value") if isinstance(nested, dict) else None)
    if not isinstance(value, str) or not value:
        report.add("Mint a Realtime client secret", "FAIL", r.status, r.excerpt())
        return None
    common.register_secret(value)
    report.add("Mint a Realtime client secret", "PASS", r.status, f"ephemeral key {common.mask(value)}")
    return value


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--credential", choices=("plan", "api-key"), default="plan", help="plan: sign in as in 06; api-key: $OPENAI_API_KEY (control)")
    p.add_argument("--auth", choices=("both", "client-secret", "direct"), default="both", help="connect with a minted client secret, the token itself, or both")
    p.add_argument("--model", default=common.DEFAULT_REALTIME_MODEL, help="Realtime model (default %(default)s)")
    p.add_argument("--voice", default="marin", help="output voice (default %(default)s)")
    p.add_argument("--prompt", default=DEFAULT_PROMPT, help="the typed message")
    p.add_argument("--input", "--input-wav", dest="input_wav", default=None, help="recording for the spoken turn (default: input.wav next to this script, else results/input.wav)")
    p.add_argument("--timeout", type=float, default=60, help="seconds to wait for each answer")
    siwc.add_args(p)
    opts = p.parse_args()
    report = common.Report(f"07_realtime_conversation-{opts.credential}")

    try:
        import websockets  # noqa: F401
    except ImportError:
        report.add("websockets package", "FAIL", None, "pip install websockets (the Docker image has it; rebuild it)")
        report.finish()
        return

    if opts.input_wav:
        wav_path = Path(opts.input_wav)
    else:
        candidates = [common.HERE / "input.wav", common.RESULTS_DIR / "input.wav"]
        wav_path = next((c for c in candidates if c.exists()), candidates[0])
        opts.input_wav = str(wav_path)
    wav: Optional[bytes] = None
    if wav_path.exists():
        wav, note = load_wav(wav_path)
        report.add("Read the recording", "PASS" if wav else "FAIL", None, note)
    else:
        report.info("Recording", f"{wav_path.name} not found, so only the typed turn runs")

    if opts.credential == "api-key":
        import os

        key = os.environ.get("OPENAI_API_KEY", "").strip()
        if not key:
            report.add("Read API key", "FAIL", None, "Set OPENAI_API_KEY (read -rs OPENAI_API_KEY && export OPENAI_API_KEY).")
            report.finish()
            return
        cred: Optional[common.Credential] = common.Credential("OpenAI API key", "api_key", key)
    else:
        cred = siwc.sign_in(report, opts)
    if not cred:
        report.finish()
        return

    if opts.auth in ("both", "client-secret"):
        secret = mint_client_secret(report, cred, opts)
        if secret:
            conversation(report, secret, "client-secret", opts, wav)
    if opts.auth in ("both", "direct"):
        conversation(report, cred.token, "direct", opts, wav)
    report.finish()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        common.interrupted()
