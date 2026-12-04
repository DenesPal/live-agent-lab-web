// Types for the GPT-Live session module. UI-independent.
import type { JsonValue, Speaker } from '#lib/store/index.ts';
import type { UserMessage } from './user-input';

export type { JsonValue, Speaker };

/** A JSON object, as received on or sent over the data channel. */
export type JsonObject = { [key: string]: JsonValue };

/** The `session` object posted to `/v1/live/sessions` (docs/gpt-live-protocol.md §2). */
export type LiveSessionConfig = JsonObject & { model: string };

/** The `response.event` envelope carrying backend (Responses delegation) events. */
export interface BackendEnvelope {
	/** The delegation the event belongs to; `null` when it is known to belong to none (typed input). */
	delegationId?: string | null;
	/** `envelope.event.type`, e.g. `response.output_item.done`. */
	eventType: string;
	/** `envelope.event`. */
	event: JsonObject;
	/** `envelope.event.item`, when present. */
	item?: JsonObject;
}

export type { UserMessage } from './user-input';

export type SendMessageResult =
	{ ok: true } | { ok: false; reason: 'closed' | 'too_large' | 'empty' };

export type EndReason = 'stopped' | 'dropped' | 'error';

export type LiveEvent =
	/** `model`: the voice model the server says it runs, when it says. */
	| { type: 'started'; sessionId?: string; model?: string }
	/** `startMs`/`endMs`: the delta's place on the session's timeline, when the server says (#138). */
	| { type: 'transcriptDelta'; speaker: Speaker; text: string; startMs?: number; endMs?: number }
	/** `session.delegation.created` with client delegation: the voice model asks the app for work (#138). */
	| { type: 'delegation'; id: string; offsetMs?: number; target?: string }
	| { type: 'usage'; usage: JsonValue }
	| { type: 'closed'; usage?: JsonValue }
	| { type: 'error'; message: string; code?: string }
	| { type: 'backendEvent'; envelope: BackendEnvelope }
	| { type: 'ended'; reason: EndReason; detail?: string };

export type LiveState = 'idle' | 'connecting' | 'live' | 'closing' | 'ended';

export interface Logger {
	debug(message: string): void;
	warn(message: string): void;
}

/** The subset of RTCDataChannel the session uses. */
export interface DataChannelLike {
	readonly readyState: string;
	send(data: string): void;
	close(): void;
	onopen: ((ev: Event) => unknown) | null;
	onclose: ((ev: Event) => unknown) | null;
	onmessage: ((ev: MessageEvent) => unknown) | null;
}

/** The subset of RTCPeerConnection the session uses. */
export interface PeerConnectionLike {
	readonly connectionState: string;
	readonly iceGatheringState: string;
	readonly localDescription: { sdp: string } | null;
	/** Gives the data channel's largest message (`maxMessageSize`, bytes) once connected. */
	readonly sctp?: { readonly maxMessageSize: number } | null;
	ontrack: ((ev: RTCTrackEvent) => unknown) | null;
	onconnectionstatechange: ((ev: Event) => unknown) | null;
	onicegatheringstatechange: ((ev: Event) => unknown) | null;
	addTrack(track: MediaStreamTrack, ...streams: MediaStream[]): unknown;
	createDataChannel(label: string): DataChannelLike;
	createOffer(): Promise<RTCSessionDescriptionInit>;
	setLocalDescription(description: RTCSessionDescriptionInit): Promise<void>;
	setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void>;
	close(): void;
}

/** Everything browser-specific, injectable for tests. */
export interface SessionDeps {
	getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
	createPeerConnection(): PeerConnectionLike;
	fetch: typeof fetch;
	/** Plays the model's audio. */
	playRemoteAudio(stream: MediaStream): void;
	/** Stops playback started by `playRemoteAudio`. */
	stopRemoteAudio(): void;
	newId(): string;
	setTimeout(fn: () => void, ms: number): unknown;
	clearTimeout(handle: unknown): void;
	logger: Logger;
}

export interface SessionOptions {
	/** Default `https://api.openai.com`. No trailing slash. */
	apiBase: string;
	apiKey: string;
	session: LiveSessionConfig;
	/** Cap on waiting for ICE gathering before posting the offer. Default 3000. */
	iceTimeoutMs?: number;
	/** How long `close()` waits for `session.closed`. Default 15000. */
	closeTimeoutMs?: number;
	/** How long a `disconnected` peer connection may recover before the session ends. Default 3000. */
	disconnectGraceMs?: number;
}

export interface LiveSession {
	readonly state: LiveState;
	readonly sessionId: string | undefined;
	/** The microphone is muted: the session stays open but sends silence. */
	readonly muted: boolean;
	/** Subscribe to events; returns an unsubscribe function. */
	on(listener: (event: LiveEvent) => void): () => void;
	/** Mic, peer connection, offer, session create, answer. Rejects on failure (and emits `ended`). */
	start(): Promise<void>;
	/** Sends a raw client event; adds an `event_id` when missing. False when the channel isn't open. */
	send(event: JsonObject): boolean;
	/** Returns a function tool's result and resumes the backend. */
	sendFunctionResult(callId: string, output: JsonValue): boolean;
	/**
	 * Adds what the user typed or pasted to the backend's conversation and, unless `respond` is
	 * false, asks it to answer (docs/gpt-live-protocol.md §10). Only while live. `too_large`: a
	 * piece doesn't fit in one data channel message, so nothing was sent.
	 */
	sendUserMessage(message: UserMessage, options?: { respond?: boolean }): SendMessageResult;
	/**
	 * The largest client event the data channel takes now, in bytes: the connection's
	 * `sctp.maxMessageSize`, capped at `MAX_EVENT_BYTES`.
	 */
	maxMessageBytes(): number;
	/**
	 * Mutes or unmutes the microphone by disabling its track (WebRTC then sends silence).
	 * Works before the mic is acquired too: the track starts in the requested state.
	 */
	setMuted(muted: boolean): void;
	/** `session.close`, wait for `session.closed` (or time out), then clean up. Idempotent. */
	close(): Promise<void>;
}

export class LiveError extends Error {
	constructor(
		message: string,
		readonly status?: number,
		readonly code?: string
	) {
		super(message);
		this.name = 'LiveError';
	}
}
