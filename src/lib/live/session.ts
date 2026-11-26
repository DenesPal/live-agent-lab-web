// One GPT-Live session over WebRTC (docs/gpt-live-protocol.md §1, §5, §6).
// Owns the mic, the peer connection and the `oai-events` data channel.
import { redactText } from '#lib/redact.ts';
import { createDispatcher } from './dispatch';
import { MAX_EVENT_BYTES, userMessageEvents } from './user-input';
import {
	LiveError,
	type EndReason,
	type JsonObject,
	type JsonValue,
	type LiveEvent,
	type LiveSession,
	type LiveState,
	type PeerConnectionLike,
	type SendMessageResult,
	type UserMessage,
	type DataChannelLike,
	type SessionDeps,
	type SessionOptions
} from './types';

export const MIC_CONSTRAINTS: MediaStreamConstraints = {
	audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
};

const DEFAULTS = { iceTimeoutMs: 3000, closeTimeoutMs: 15000, disconnectGraceMs: 3000 };

/** Reads `{ error: { message, code } }` from an API error body, falling back to the raw text. */
export function apiErrorMessage(status: number, body: string): { message: string; code?: string } {
	try {
		const json = JSON.parse(body) as { error?: { message?: unknown; code?: unknown } };
		const message = typeof json.error?.message === 'string' ? json.error.message : undefined;
		const code = typeof json.error?.code === 'string' ? json.error.code : undefined;
		if (message) return { message: redactText(`HTTP ${status}: ${message}`), code };
	} catch {
		// not JSON
	}
	const text = redactText(body.trim()).slice(0, 300);
	return { message: `HTTP ${status}${text ? `: ${text}` : ''}` };
}

function errorMessage(e: unknown): string {
	return redactText(e instanceof Error ? e.message : String(e));
}

export function createSession(options: SessionOptions, deps: SessionDeps): LiveSession {
	const opts = { ...DEFAULTS, ...options };
	const listeners = new Set<(event: LiveEvent) => void>();
	const dispatcher = createDispatcher(deps.logger);

	let state: LiveState = 'idle';
	let sessionId: string | undefined;
	let mic: MediaStream | undefined;
	let muted = false;
	let pc: PeerConnectionLike | undefined;
	let dc: DataChannelLike | undefined;
	let disconnectTimer: unknown;
	let closedWaiter: (() => void) | undefined;
	let closing: Promise<void> | undefined;
	/** Cancels the in-flight session-create request when the session ends early. */
	let abort: AbortController | undefined;
	/** close() was called: start() then returns quietly instead of rejecting. */
	let stoppedByClose = false;
	/** Reads `state` without TypeScript narrowing: callbacks change it across awaits. */
	const current = (): LiveState => state;

	function emit(event: LiveEvent) {
		for (const listener of [...listeners]) {
			try {
				listener(event);
			} catch (e) {
				deps.logger.warn(`listener threw on ${event.type}: ${errorMessage(e)}`);
			}
		}
	}

	function cleanup() {
		if (disconnectTimer !== undefined) deps.clearTimeout(disconnectTimer);
		disconnectTimer = undefined;
		mic?.getTracks().forEach((t) => t.stop());
		mic = undefined;
		if (dc) {
			dc.onmessage = dc.onclose = dc.onopen = null;
			try {
				dc.close();
			} catch {
				// already closed
			}
		}
		dc = undefined;
		if (pc) {
			pc.onconnectionstatechange = pc.ontrack = pc.onicegatheringstatechange = null;
			try {
				pc.close();
			} catch {
				// already closed
			}
		}
		pc = undefined;
		deps.stopRemoteAudio();
	}

	/** Ends the session once: cleans up and emits `ended`. */
	function end(reason: EndReason, detail?: string) {
		if (state === 'ended') return;
		state = 'ended';
		closedWaiter?.();
		abort?.abort();
		cleanup();
		emit({ type: 'ended', reason, detail });
	}

	function onMessage(raw: unknown) {
		for (const event of dispatcher.dispatch(raw)) {
			if (event.type === 'started') {
				sessionId = event.sessionId ?? sessionId;
				if (state === 'connecting') state = 'live';
			}
			emit(event);
			// After emitting, so listeners see `closed` (with usage) before `ended`.
			if (event.type === 'closed') {
				if (closedWaiter) closedWaiter();
				else end('dropped', 'closed by the server');
			}
		}
	}

	function onConnectionState() {
		const s = pc?.connectionState;
		deps.logger.debug(`peer connection ${s}`);
		if (state === 'closing' && (s === 'failed' || s === 'closed')) {
			// No session.closed can arrive any more: finish the close now.
			closedWaiter?.();
			return;
		}
		if (state !== 'live' && state !== 'connecting') return;
		if (s === 'failed' || s === 'closed') {
			end('dropped', `connection ${s}`);
		} else if (s === 'disconnected') {
			// Often recovers on its own within a second or two; end only if it doesn't.
			if (disconnectTimer === undefined) {
				disconnectTimer = deps.setTimeout(() => {
					disconnectTimer = undefined;
					if (pc?.connectionState === 'disconnected') end('dropped', 'connection disconnected');
				}, opts.disconnectGraceMs);
			}
		} else if (s === 'connected' && disconnectTimer !== undefined) {
			deps.clearTimeout(disconnectTimer);
			disconnectTimer = undefined;
		}
	}

	function waitForIce(peer: PeerConnectionLike): Promise<void> {
		if (peer.iceGatheringState === 'complete') return Promise.resolve();
		return new Promise((resolve) => {
			const timer = deps.setTimeout(done, opts.iceTimeoutMs);
			function done() {
				deps.clearTimeout(timer);
				peer.onicegatheringstatechange = null;
				resolve();
			}
			peer.onicegatheringstatechange = () => {
				if (peer.iceGatheringState === 'complete') done();
			};
		});
	}

	function send(event: JsonObject): boolean {
		if (!dc || dc.readyState !== 'open') {
			deps.logger.warn(`data channel not open, dropped ${JSON.stringify(event.type)}`);
			return false;
		}
		const withId = event.event_id ? event : { ...event, event_id: deps.newId() };
		try {
			dc.send(JSON.stringify(withId));
		} catch (e) {
			deps.logger.warn(`send failed for ${JSON.stringify(event.type)}: ${errorMessage(e)}`);
			return false;
		}
		return true;
	}

	function maxMessageBytes(): number {
		const size = pc?.sctp?.maxMessageSize;
		return typeof size === 'number' && Number.isFinite(size) && size > 0
			? Math.min(size, MAX_EVENT_BYTES)
			: MAX_EVENT_BYTES;
	}

	async function start(): Promise<void> {
		if (state !== 'idle') throw new LiveError('A session can only be started once.');
		state = 'connecting';
		/** Every await can race with close() or a drop; stop quietly when it did. */
		const cancelled = () => current() !== 'connecting';
		try {
			let stream: MediaStream;
			try {
				stream = await deps.getUserMedia(MIC_CONSTRAINTS);
			} catch (e) {
				throw new LiveError(`Microphone unavailable: ${errorMessage(e)}`, undefined, 'microphone');
			}
			if (cancelled()) {
				// Closed while the permission prompt was open: release the mic we just got.
				stream.getTracks().forEach((t) => t.stop());
				return;
			}
			mic = stream;
			const track = stream.getAudioTracks()[0];
			if (!track) throw new LiveError('No microphone track.', undefined, 'microphone');
			// Muted before the mic arrived (e.g. during the permission prompt): start silent.
			track.enabled = !muted;

			const peer = deps.createPeerConnection();
			pc = peer;
			peer.ontrack = (e) => {
				const remote = e.streams[0];
				if (remote) deps.playRemoteAudio(remote);
			};
			peer.onconnectionstatechange = onConnectionState;
			peer.addTrack(track, stream);

			// The data channel must exist before the offer.
			const channel = peer.createDataChannel('oai-events');
			dc = channel;
			channel.onmessage = (e) => onMessage(e.data);
			channel.onclose = () => {
				if (state === 'live' || state === 'connecting') end('dropped', 'data channel closed');
				else if (state === 'closing') closedWaiter?.();
			};

			const offer = await peer.createOffer();
			if (cancelled()) return;
			await peer.setLocalDescription(offer);
			if (cancelled()) return;
			await waitForIce(peer);
			if (cancelled()) return;
			const sdp = peer.localDescription?.sdp;
			if (!sdp) throw new LiveError('No local SDP offer.');

			let response: Response;
			abort = new AbortController();
			try {
				response = await deps.fetch(`${opts.apiBase}/v1/live/sessions`, {
					method: 'POST',
					headers: {
						'Content-Type': 'application/json',
						Authorization: `Bearer ${opts.apiKey}`
					},
					body: JSON.stringify({ session: opts.session, transport: { type: 'webrtc', sdp } }),
					signal: abort.signal
				});
			} catch (e) {
				if (cancelled()) return; // aborted by close()
				throw new LiveError(
					`Could not reach ${opts.apiBase}: ${errorMessage(e)}`,
					undefined,
					'network'
				);
			}
			const body = await response.text();
			// If close() won the race after the server created the session, it can't be told to
			// close (no data channel yet); the server ends it when WebRTC never connects.
			if (cancelled()) return;
			if (!response.ok) {
				const { message, code } = apiErrorMessage(response.status, body);
				throw new LiveError(message, response.status, code);
			}
			let answer: string | undefined;
			try {
				const json = JSON.parse(body) as {
					session?: { id?: unknown };
					transport?: { sdp?: unknown };
				};
				if (typeof json.session?.id === 'string') sessionId = json.session.id;
				if (typeof json.transport?.sdp === 'string') answer = json.transport.sdp;
			} catch {
				// handled below
			}
			if (!answer) throw new LiveError('Session created but no SDP answer in the response.');
			await peer.setRemoteDescription({ type: 'answer', sdp: answer });
			deps.logger.debug(`session created ${sessionId ?? '(no id)'}`);
		} catch (e) {
			// A deliberate stop makes pending browser calls (setRemoteDescription, reading the
			// aborted response, a late mic denial) reject; that's not a failure.
			if (stoppedByClose) return;
			const err = e instanceof LiveError ? e : new LiveError(errorMessage(e));
			if (current() !== 'ended') {
				emit({ type: 'error', message: err.message, code: err.code });
				end('error', err.message);
			}
			throw err;
		}
	}

	function close(): Promise<void> {
		if (state !== 'ended') stoppedByClose = true;
		if (closing) return closing;
		if (state === 'ended') return Promise.resolve();
		if (state !== 'live') {
			// Not live yet (or never started): nothing to tell the server.
			end('stopped');
			return Promise.resolve();
		}
		state = 'closing';
		closing = new Promise<void>((resolve) => {
			const timer = deps.setTimeout(() => {
				deps.logger.warn(`session.closed not received within ${opts.closeTimeoutMs} ms`);
				finish();
			}, opts.closeTimeoutMs);
			function finish() {
				deps.clearTimeout(timer);
				closedWaiter = undefined;
				end('stopped');
				resolve();
			}
			closedWaiter = finish;
			if (!send({ type: 'session.close' })) finish();
		});
		return closing;
	}

	return {
		get state() {
			return state;
		},
		get sessionId() {
			return sessionId;
		},
		get muted() {
			return muted;
		},
		on(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		start,
		send,
		sendFunctionResult(callId: string, output: JsonValue) {
			// Both events or neither: an item without response.create would stall the backend.
			if (!dc || dc.readyState !== 'open') {
				deps.logger.warn(`data channel not open, function result for ${callId} dropped`);
				return false;
			}
			// Strings go through as-is (already serialized); everything else is JSON-encoded.
			const ok = send({
				type: 'response.item.create',
				item: {
					type: 'function_call_output',
					call_id: callId,
					output: typeof output === 'string' ? output : JSON.stringify(output)
				}
			});
			// Appending the item alone doesn't resume the backend; response.create does.
			return ok && send({ type: 'response.create' });
		},
		sendUserMessage(message: UserMessage, { respond = true } = {}): SendMessageResult {
			const channel = dc;
			if (state !== 'live' || !channel || channel.readyState !== 'open') {
				return { ok: false, reason: 'closed' };
			}
			const limit = maxMessageBytes();
			const built = userMessageEvents(message, limit);
			if (!built.ok) {
				const empty = !message.text.trim() && message.images.length === 0 && !message.files?.length;
				return { ok: false, reason: empty ? 'empty' : 'too_large' };
			}
			deps.logger.debug(`user message: ${built.events.length} item(s), limit ${limit} bytes`);
			// The items first, then one response.create: appending alone doesn't resume the backend.
			// Ids given now, so each event is measured as it will go out. A part refused after
			// others were accepted would be sent again by a retry, so check all before sending any.
			const events: JsonObject[] = (
				respond ? [...built.events, { type: 'response.create' }] : built.events
			).map((event) => ({ ...event, event_id: deps.newId() }));
			if (events.some((e) => new TextEncoder().encode(JSON.stringify(e)).length > limit)) {
				return { ok: false, reason: 'too_large' };
			}
			for (const event of events) {
				// Still open: the browser refused the message itself (too large after all).
				if (!send(event)) {
					return { ok: false, reason: channel.readyState === 'open' ? 'too_large' : 'closed' };
				}
			}
			return { ok: true };
		},
		maxMessageBytes,
		setMuted(value: boolean) {
			muted = value;
			mic?.getAudioTracks().forEach((t) => (t.enabled = !value));
		},
		close
	};
}
