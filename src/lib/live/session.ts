// One GPT-Live session over WebRTC (docs/gpt-live-protocol.md §1, §5, §6).
// Owns the mic, the peer connection and the `oai-events` data channel.
import { redactText } from '#lib/redact.ts';
import { createDispatcher } from './dispatch';
import {
	LiveError,
	type EndReason,
	type JsonObject,
	type JsonValue,
	type LiveEvent,
	type LiveSession,
	type LiveState,
	type PeerConnectionLike,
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
		if (message) return { message: `HTTP ${status}: ${message}`, code };
	} catch {
		// not JSON
	}
	const text = redactText(body.trim()).slice(0, 300);
	return { message: `HTTP ${status}${text ? `: ${text}` : ''}` };
}

export function createSession(options: SessionOptions, deps: SessionDeps): LiveSession {
	const opts = { ...DEFAULTS, ...options };
	const listeners = new Set<(event: LiveEvent) => void>();
	const dispatcher = createDispatcher(deps.logger);

	let state: LiveState = 'idle';
	let sessionId: string | undefined;
	let mic: MediaStream | undefined;
	let pc: PeerConnectionLike | undefined;
	let dc: DataChannelLike | undefined;
	let disconnectTimer: unknown;
	let closedWaiter: (() => void) | undefined;
	let closing: Promise<void> | undefined;
	/** Reads `state` without TypeScript narrowing: callbacks change it across awaits. */
	const current = (): LiveState => state;

	function emit(event: LiveEvent) {
		for (const listener of [...listeners]) {
			try {
				listener(event);
			} catch (e) {
				deps.logger.warn(`listener threw on ${event.type}: ${String(e)}`);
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
			if (event.type === 'closed') closedWaiter?.();
		}
	}

	function onConnectionState() {
		const s = pc?.connectionState;
		deps.logger.debug(`peer connection ${s}`);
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
		dc.send(JSON.stringify(withId));
		return true;
	}

	async function start(): Promise<void> {
		if (state !== 'idle') throw new LiveError('A session can only be started once.');
		state = 'connecting';
		try {
			try {
				mic = await deps.getUserMedia(MIC_CONSTRAINTS);
			} catch (e) {
				throw new LiveError(
					`Microphone unavailable: ${e instanceof Error ? e.message : String(e)}`,
					undefined,
					'microphone'
				);
			}
			if (current() !== 'connecting') return; // closed while waiting for the mic
			const track = mic.getAudioTracks()[0];
			if (!track) throw new LiveError('No microphone track.', undefined, 'microphone');

			pc = deps.createPeerConnection();
			pc.ontrack = (e) => {
				const stream = e.streams[0];
				if (stream) deps.playRemoteAudio(stream);
			};
			pc.onconnectionstatechange = onConnectionState;
			pc.addTrack(track, mic);

			// The data channel must exist before the offer.
			dc = pc.createDataChannel('oai-events');
			dc.onmessage = (e) => onMessage(e.data);
			dc.onclose = () => {
				if (state === 'live' || state === 'connecting') end('dropped', 'data channel closed');
			};

			await pc.setLocalDescription(await pc.createOffer());
			await waitForIce(pc);
			const sdp = pc.localDescription?.sdp;
			if (!sdp) throw new LiveError('No local SDP offer.');
			if (current() !== 'connecting') return;

			let response: Response;
			try {
				response = await deps.fetch(`${opts.apiBase}/v1/live/sessions`, {
					method: 'POST',
					headers: {
						'Content-Type': 'application/json',
						Authorization: `Bearer ${opts.apiKey}`
					},
					body: JSON.stringify({ session: opts.session, transport: { type: 'webrtc', sdp } })
				});
			} catch (e) {
				throw new LiveError(
					`Could not reach ${opts.apiBase}: ${e instanceof Error ? e.message : String(e)}`,
					undefined,
					'network'
				);
			}
			const body = await response.text();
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
			if (current() !== 'connecting') return;
			await pc.setRemoteDescription({ type: 'answer', sdp: answer });
			deps.logger.debug(`session created ${sessionId ?? '(no id)'}`);
		} catch (e) {
			const err = e instanceof LiveError ? e : new LiveError(String(e));
			if (current() !== 'ended') {
				emit({ type: 'error', message: err.message, code: err.code });
				end('error', err.message);
			}
			throw err;
		}
	}

	function close(): Promise<void> {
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
		on(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		start,
		send,
		sendFunctionResult(callId: string, output: JsonValue) {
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
		close
	};
}
