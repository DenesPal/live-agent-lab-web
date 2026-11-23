// Test doubles for SessionDeps. Used by unit tests only.
import type { DataChannelLike, JsonObject, Logger, PeerConnectionLike, SessionDeps } from './types';

export class FakeDataChannel implements DataChannelLike {
	readyState = 'connecting';
	sent: JsonObject[] = [];
	onopen: ((ev: Event) => unknown) | null = null;
	onclose: ((ev: Event) => unknown) | null = null;
	onmessage: ((ev: MessageEvent) => unknown) | null = null;

	send(data: string) {
		this.sent.push(JSON.parse(data) as JsonObject);
	}
	close() {
		this.readyState = 'closed';
	}
	open() {
		this.readyState = 'open';
		this.onopen?.(new Event('open'));
	}
	/** Simulates a server message. */
	receive(data: unknown) {
		this.onmessage?.({
			data: typeof data === 'string' ? data : JSON.stringify(data)
		} as MessageEvent);
	}
	remoteClose() {
		this.readyState = 'closed';
		this.onclose?.(new Event('close'));
	}
	sentTypes() {
		return this.sent.map((e) => e.type);
	}
}

export class FakePeerConnection implements PeerConnectionLike {
	connectionState = 'new';
	iceGatheringState = 'new';
	localDescription: { sdp: string } | null = null;
	remoteDescription: RTCSessionDescriptionInit | undefined;
	ontrack: ((ev: RTCTrackEvent) => unknown) | null = null;
	onconnectionstatechange: ((ev: Event) => unknown) | null = null;
	onicegatheringstatechange: ((ev: Event) => unknown) | null = null;
	tracks: MediaStreamTrack[] = [];
	channels: FakeDataChannel[] = [];
	closed = false;
	/** Order of calls, to check the data channel is created before the offer. */
	calls: string[] = [];

	addTrack(track: MediaStreamTrack) {
		this.tracks.push(track);
	}
	createDataChannel(label: string) {
		this.calls.push(`createDataChannel:${label}`);
		const dc = new FakeDataChannel();
		this.channels.push(dc);
		return dc;
	}
	createOffer() {
		this.calls.push('createOffer');
		return Promise.resolve({ type: 'offer' as const, sdp: 'v=0 offer' });
	}
	setLocalDescription(d: RTCSessionDescriptionInit) {
		this.localDescription = { sdp: d.sdp ?? '' };
		this.iceGatheringState = 'complete';
		return Promise.resolve();
	}
	setRemoteDescription(d: RTCSessionDescriptionInit) {
		this.remoteDescription = d;
		return Promise.resolve();
	}
	close() {
		this.closed = true;
		this.connectionState = 'closed';
	}
	setConnectionState(s: string) {
		this.connectionState = s;
		this.onconnectionstatechange?.(new Event('connectionstatechange'));
	}
}

export class FakeTrack {
	stopped = false;
	enabled = true;
	stop() {
		this.stopped = true;
	}
}

export function fakeStream(track = new FakeTrack()) {
	return {
		track,
		stream: {
			getTracks: () => [track],
			getAudioTracks: () => [track]
		} as unknown as MediaStream
	};
}

/** Manual clock: timers run only when `advance` passes their due time. */
export class FakeClock {
	now = 0;
	private timers = new Map<number, { at: number; fn: () => void }>();
	private next = 1;
	setTimeout = (fn: () => void, ms: number) => {
		const id = this.next++;
		this.timers.set(id, { at: this.now + ms, fn });
		return id;
	};
	clearTimeout = (id: unknown) => {
		this.timers.delete(id as number);
	};
	advance(ms: number) {
		this.now += ms;
		for (const [id, t] of [...this.timers]) {
			if (t.at <= this.now) {
				this.timers.delete(id);
				t.fn();
			}
		}
	}
	get pending() {
		return this.timers.size;
	}
}

export function memoryLogger(): Logger & { lines: string[] } {
	const lines: string[] = [];
	return {
		lines,
		debug: (m) => lines.push(`debug ${m}`),
		warn: (m) => lines.push(`warn ${m}`)
	};
}

export interface FakeEnv {
	deps: SessionDeps;
	pc: FakePeerConnection;
	clock: FakeClock;
	track: FakeTrack;
	logger: ReturnType<typeof memoryLogger>;
	requests: { url: string; init: RequestInit | undefined }[];
	played: MediaStream[];
	stopAudioCalls: number;
}

export function fakeEnv(
	response: () => Response = () =>
		new Response(JSON.stringify({ session: { id: 'sess_1' }, transport: { sdp: 'v=0 answer' } }), {
			status: 201
		})
): FakeEnv {
	const pc = new FakePeerConnection();
	const clock = new FakeClock();
	const { track, stream } = fakeStream();
	const logger = memoryLogger();
	let n = 0;
	const env: FakeEnv = {
		pc,
		clock,
		track,
		logger,
		requests: [],
		played: [],
		stopAudioCalls: 0,
		deps: {
			getUserMedia: () => Promise.resolve(stream),
			createPeerConnection: () => pc,
			fetch: (input, init) => {
				env.requests.push({ url: input instanceof Request ? input.url : input.toString(), init });
				return Promise.resolve(response());
			},
			playRemoteAudio: (s) => env.played.push(s),
			stopRemoteAudio: () => {
				env.stopAudioCalls++;
			},
			newId: () => `evt_${++n}`,
			setTimeout: clock.setTimeout,
			clearTimeout: clock.clearTimeout,
			logger
		}
	};
	return env;
}
