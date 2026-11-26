import { describe, expect, it } from 'vitest';
import { fakeEnv } from './fakes';
import { MAX_EVENT_BYTES } from './user-input';
import { apiErrorMessage, createSession, MIC_CONSTRAINTS } from './session';
import { LiveError, type LiveEvent, type SessionDeps } from './types';

const options = {
	apiBase: 'https://api.example.test',
	apiKey: 'test-key',
	session: { model: 'gpt-live-test', instructions: 'hi' }
};

async function startedSession(env = fakeEnv()) {
	const session = createSession(options, env.deps);
	const events: LiveEvent[] = [];
	session.on((e) => events.push(e));
	await session.start();
	const dc = env.pc.channels[0];
	dc.open();
	dc.receive({ type: 'session.started', session: { id: 'sess_1' } });
	return { env, session, events, dc };
}

describe('createSession: start', () => {
	it('creates the data channel before the offer and posts the SDP', async () => {
		const env = fakeEnv();
		let constraints: MediaStreamConstraints | undefined;
		const original = env.deps;
		env.deps = {
			...original,
			getUserMedia: (c) => {
				constraints = c;
				return original.getUserMedia(c);
			}
		};
		const { session } = await startedSession(env);

		expect(constraints).toEqual(MIC_CONSTRAINTS);
		expect(env.pc.calls).toEqual(['createDataChannel:oai-events', 'createOffer']);
		expect(env.requests).toHaveLength(1);
		const { url, init } = env.requests[0];
		expect(url).toBe('https://api.example.test/v1/live/sessions');
		expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer test-key');
		expect(JSON.parse(init?.body as string)).toEqual({
			session: options.session,
			transport: { type: 'webrtc', sdp: 'v=0 offer' }
		});
		expect(env.pc.remoteDescription).toEqual({ type: 'answer', sdp: 'v=0 answer' });
		expect(session.state).toBe('live');
		expect(session.sessionId).toBe('sess_1');
	});

	it('stays connecting until session.started', async () => {
		const env = fakeEnv();
		const session = createSession(options, env.deps);
		await session.start();
		expect(session.state).toBe('connecting');
	});

	it('waits for ICE gathering, capped by a timeout', async () => {
		const env = fakeEnv();
		env.pc.setLocalDescription = (d) => {
			env.pc.localDescription = { sdp: d.sdp ?? '' };
			env.pc.iceGatheringState = 'gathering';
			return Promise.resolve();
		};
		const session = createSession({ ...options, iceTimeoutMs: 3000 }, env.deps);
		const started = session.start();
		await Promise.resolve();
		await Promise.resolve();
		await Promise.resolve();
		expect(env.requests).toHaveLength(0);
		env.clock.advance(3000);
		await started;
		expect(env.requests).toHaveLength(1);
	});

	it('plays remote audio from the track event', async () => {
		const { env } = await startedSession();
		const stream = {} as MediaStream;
		env.pc.ontrack?.({ streams: [stream] } as unknown as RTCTrackEvent);
		expect(env.played).toEqual([stream]);
	});

	it('rejects with the API error on HTTP 4xx and cleans up', async () => {
		const env = fakeEnv(
			() =>
				new Response(
					JSON.stringify({ error: { message: 'Incorrect API key', code: 'invalid_api_key' } }),
					{
						status: 401
					}
				)
		);
		const session = createSession(options, env.deps);
		const events: LiveEvent[] = [];
		session.on((e) => events.push(e));
		const err = await session.start().catch((e: unknown) => e);
		expect(err).toBeInstanceOf(LiveError);
		expect((err as LiveError).status).toBe(401);
		expect((err as LiveError).message).toBe('HTTP 401: Incorrect API key');
		expect(events.map((e) => e.type)).toEqual(['error', 'ended']);
		expect(events[1]).toMatchObject({ reason: 'error' });
		expect(env.track.stopped).toBe(true);
		expect(env.pc.closed).toBe(true);
		expect(session.state).toBe('ended');
	});

	it('reports a missing microphone', async () => {
		const env = fakeEnv();
		env.deps.getUserMedia = () => Promise.reject(new Error('Permission denied'));
		const session = createSession(options, env.deps);
		await expect(session.start()).rejects.toMatchObject({
			code: 'microphone',
			message: 'Microphone unavailable: Permission denied'
		});
	});

	it('reports a network failure', async () => {
		const env = fakeEnv();
		env.deps.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
		const session = createSession(options, env.deps);
		await expect(session.start()).rejects.toMatchObject({ code: 'network' });
	});

	it('rejects a 2xx response without an SDP answer', async () => {
		const env = fakeEnv(() => new Response('{}', { status: 201 }));
		await expect(createSession(options, env.deps).start()).rejects.toThrow(/no SDP answer/);
	});

	it('can only start once', async () => {
		const { session } = await startedSession();
		await expect(session.start()).rejects.toThrow(/only be started once/);
	});
});

describe('createSession: events and sending', () => {
	it('forwards dispatched events to listeners', async () => {
		const { events, dc } = await startedSession();
		dc.receive({ type: 'session.output_transcript.delta', delta: 'Hello' });
		expect(events.map((e) => e.type)).toEqual(['started', 'transcriptDelta']);
	});

	it('keeps going when a listener throws', async () => {
		const { session, dc, env } = await startedSession();
		const seen: string[] = [];
		session.on(() => {
			throw new Error('boom');
		});
		session.on((e) => seen.push(e.type));
		dc.receive({ type: 'session.output_transcript.delta', delta: 'x' });
		expect(seen).toEqual(['transcriptDelta']);
		expect(env.logger.lines.some((l) => l.includes('listener threw'))).toBe(true);
	});

	it('sendFunctionResult sends the output item then response.create', async () => {
		const { session, dc } = await startedSession();
		expect(session.sendFunctionResult('call_1', { status: 'saved' })).toBe(true);
		expect(dc.sent).toEqual([
			{
				type: 'response.item.create',
				event_id: 'evt_1',
				item: { type: 'function_call_output', call_id: 'call_1', output: '{"status":"saved"}' }
			},
			{ type: 'response.create', event_id: 'evt_2' }
		]);
	});

	it('passes string outputs through unchanged', async () => {
		const { session, dc } = await startedSession();
		session.sendFunctionResult('c', 'done');
		expect((dc.sent[0].item as { output: string }).output).toBe('done');
	});

	it('sendUserMessage adds the user message to the backend, then response.create', async () => {
		const { session, dc } = await startedSession();
		const image = 'data:image/jpeg;base64,QUJD';
		expect(session.sendUserMessage({ text: 'Spell it Szőke', images: [image] })).toEqual({
			ok: true
		});
		expect(dc.sent).toEqual([
			{
				type: 'response.item.create',
				event_id: 'evt_1',
				item: {
					type: 'message',
					role: 'user',
					content: [
						{ type: 'input_text', text: 'Typed by the user:\nSpell it Szőke' },
						{ type: 'input_image', image_url: image, detail: 'auto' }
					]
				}
			},
			{ type: 'response.create', event_id: 'evt_2' }
		]);
	});

	it('sendUserMessage sends nothing when it is not live, empty or too large', async () => {
		const env = fakeEnv();
		const early = createSession(options, env.deps);
		await early.start();
		env.pc.channels[0].open();
		// Connecting: session.started has not arrived.
		expect(early.sendUserMessage({ text: 'hi', images: [] })).toEqual({
			ok: false,
			reason: 'closed'
		});

		const { session, dc } = await startedSession();
		expect(session.sendUserMessage({ text: ' ', images: [] })).toEqual({
			ok: false,
			reason: 'empty'
		});
		const huge = `data:image/jpeg;base64,${'A'.repeat(MAX_EVENT_BYTES)}`;
		expect(session.sendUserMessage({ text: 'x', images: [huge] })).toEqual({
			ok: false,
			reason: 'too_large'
		});
		expect(dc.sent).toEqual([]);
		void session.close();
		expect(session.sendUserMessage({ text: 'late', images: [] })).toEqual({
			ok: false,
			reason: 'closed'
		});
	});

	it('sendUserMessage can leave response.create to the caller', async () => {
		const { session, dc } = await startedSession();
		expect(session.sendUserMessage({ text: 'x', images: [] }, { respond: false })).toEqual({
			ok: true
		});
		expect(dc.sentTypes()).toEqual(['response.item.create']);
	});

	it('keeps to the connection’s message size, checking every piece before sending any', async () => {
		const env = fakeEnv();
		const { session, dc } = await startedSession(env);
		expect(session.maxMessageBytes()).toBe(MAX_EVENT_BYTES);
		// No a=max-message-size in the answer: the browser allows 64 KiB.
		Object.assign(env.pc, { sctp: { maxMessageSize: 65_536 } });
		expect(session.maxMessageBytes()).toBe(65_536);
		const image = (n: number) => `data:image/jpeg;base64,${'A'.repeat(n)}`;
		expect(session.sendUserMessage({ text: 'x', images: [image(10_000), image(70_000)] })).toEqual({
			ok: false,
			reason: 'too_large'
		});
		expect(dc.sent).toEqual([]);
		expect(session.sendUserMessage({ text: 'x', images: [image(40_000), image(40_000)] })).toEqual({
			ok: true
		});
		expect(dc.sentTypes()).toEqual([
			'response.item.create',
			'response.item.create',
			'response.item.create',
			'response.create'
		]);
		Object.assign(env.pc, { sctp: { maxMessageSize: Infinity } });
		expect(session.maxMessageBytes()).toBe(MAX_EVENT_BYTES);
	});

	it('measures events with their event ids, so no part of a split message goes out alone', async () => {
		const env = fakeEnv();
		// An id far longer than the room the builder leaves for it.
		env.deps.newId = () => 'e'.repeat(300);
		const { session, dc } = await startedSession(env);
		Object.assign(env.pc, { sctp: { maxMessageSize: 4_000 } });
		const image = (n: number) => `data:image/jpeg;base64,${'A'.repeat(n)}`;
		// Each image's own event fits 4,000 bytes without the long id and not with it.
		expect(session.sendUserMessage({ text: 'x', images: [image(3_800), image(3_800)] })).toEqual({
			ok: false,
			reason: 'too_large'
		});
		expect(dc.sent).toEqual([]);
	});

	it('reports too_large when the browser refuses a message on an open channel', async () => {
		const { session, dc } = await startedSession();
		dc.send = () => {
			throw new TypeError('Message too large');
		};
		expect(session.sendUserMessage({ text: 'x', images: [] })).toEqual({
			ok: false,
			reason: 'too_large'
		});
	});

	it('does not send when the channel is not open', async () => {
		const env = fakeEnv();
		const session = createSession(options, env.deps);
		await session.start();
		expect(session.send({ type: 'x' })).toBe(false);
		expect(env.pc.channels[0].sent).toEqual([]);
	});
});

describe('createSession: close', () => {
	it('sends session.close and ends on session.closed', async () => {
		const { session, events, dc, env } = await startedSession();
		const closed = session.close();
		expect(session.state).toBe('closing');
		expect(dc.sentTypes()).toEqual(['session.close']);
		dc.receive({ type: 'session.closed', usage: { total_tokens: 3 } });
		await closed;
		expect(events.slice(-2)).toEqual([
			{ type: 'closed', usage: { total_tokens: 3 } },
			{ type: 'ended', reason: 'stopped', detail: undefined }
		]);
		expect(env.track.stopped).toBe(true);
		expect(env.pc.closed).toBe(true);
		expect(env.stopAudioCalls).toBe(1);
		expect(env.clock.pending).toBe(0);
	});

	it('times out after closeTimeoutMs without session.closed', async () => {
		const { session, events, env } = await startedSession();
		const closed = session.close();
		env.clock.advance(14_999);
		expect(session.state).toBe('closing');
		env.clock.advance(1);
		await closed;
		expect(session.state).toBe('ended');
		expect(events.at(-1)).toMatchObject({ type: 'ended', reason: 'stopped' });
		expect(env.logger.lines.some((l) => l.includes('not received within 15000 ms'))).toBe(true);
	});

	it('is idempotent', async () => {
		const { session, dc, events } = await startedSession();
		const a = session.close();
		const b = session.close();
		expect(a).toBe(b);
		dc.receive({ type: 'session.closed' });
		await a;
		await session.close();
		expect(dc.sentTypes()).toEqual(['session.close']);
		expect(events.filter((e) => e.type === 'ended')).toHaveLength(1);
	});

	it('ends immediately when not live yet', async () => {
		const env = fakeEnv();
		const session = createSession(options, env.deps);
		await session.start();
		await session.close();
		expect(session.state).toBe('ended');
		expect(env.pc.channels[0].sent).toEqual([]);
	});
});

describe('createSession: connection drop', () => {
	it('ends with dropped on failed', async () => {
		const { env, events, session } = await startedSession();
		env.pc.setConnectionState('failed');
		expect(session.state).toBe('ended');
		expect(events.at(-1)).toEqual({
			type: 'ended',
			reason: 'dropped',
			detail: 'connection failed'
		});
		expect(env.track.stopped).toBe(true);
	});

	it('gives disconnected a grace period', async () => {
		const { env, session } = await startedSession();
		env.pc.setConnectionState('disconnected');
		env.clock.advance(2000);
		env.pc.setConnectionState('connected');
		env.clock.advance(5000);
		expect(session.state).toBe('live');

		env.pc.setConnectionState('disconnected');
		env.clock.advance(3000);
		expect(session.state).toBe('ended');
	});

	it('ends with dropped when the data channel closes', async () => {
		const { dc, events } = await startedSession();
		dc.remoteClose();
		expect(events.at(-1)).toMatchObject({ type: 'ended', reason: 'dropped' });
	});

	it('emits ended only once', async () => {
		const { env, events, dc } = await startedSession();
		env.pc.setConnectionState('failed');
		dc.remoteClose();
		env.pc.setConnectionState('failed');
		expect(events.filter((e) => e.type === 'ended')).toHaveLength(1);
	});
});

describe('apiErrorMessage', () => {
	it('uses the JSON error message', () => {
		expect(apiErrorMessage(400, '{"error":{"message":"bad model","code":"x"}}')).toEqual({
			message: 'HTTP 400: bad model',
			code: 'x'
		});
	});
	it('falls back to redacted text', () => {
		const fake = ['sk', 'proj', 'abcdefghijklmnop1234'].join('-');
		expect(apiErrorMessage(500, `oops ${fake}`).message).toBe('HTTP 500: oops sk-…1234');
		expect(apiErrorMessage(502, '').message).toBe('HTTP 502');
	});
});

// Type check: the fake deps satisfy the real interface.
const _deps: SessionDeps = fakeEnv().deps;
void _deps;

function deferred<T>() {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

const flush = async () => {
	for (let i = 0; i < 10; i++) await Promise.resolve();
};

describe('createSession: close() racing start()', () => {
	it('releases the mic when closed during the permission prompt', async () => {
		const env = fakeEnv();
		const mic = deferred<MediaStream>();
		const real = env.deps;
		env.deps = { ...real, getUserMedia: () => mic.promise };
		const session = createSession(options, env.deps);
		const events: LiveEvent[] = [];
		session.on((e) => events.push(e));
		const started = session.start();
		await session.close();
		mic.resolve(await real.getUserMedia(MIC_CONSTRAINTS));
		await expect(started).resolves.toBeUndefined();
		expect(env.track.stopped).toBe(true);
		expect(env.pc.channels).toHaveLength(0);
		expect(events.map((e) => e.type)).toEqual(['ended']);
	});

	it('returns quietly when closed during ICE gathering', async () => {
		const env = fakeEnv();
		env.pc.setLocalDescription = (d) => {
			env.pc.localDescription = { sdp: d.sdp ?? '' };
			env.pc.iceGatheringState = 'gathering';
			return Promise.resolve();
		};
		const session = createSession(options, env.deps);
		const started = session.start();
		await flush();
		await session.close();
		env.clock.advance(3000);
		await expect(started).resolves.toBeUndefined();
		expect(env.requests).toHaveLength(0);
	});

	it('aborts the session-create request when closed during it', async () => {
		const env = fakeEnv();
		let signal: AbortSignal | undefined;
		const response = deferred<Response>();
		env.deps = {
			...env.deps,
			fetch: (_input, init) => {
				signal = init?.signal ?? undefined;
				signal?.addEventListener('abort', () =>
					response.reject(new DOMException('aborted', 'AbortError'))
				);
				return response.promise;
			}
		};
		const session = createSession(options, env.deps);
		const started = session.start();
		await flush();
		expect(signal).toBeDefined();
		await session.close();
		expect(signal?.aborted).toBe(true);
		await expect(started).resolves.toBeUndefined();
		expect(session.state).toBe('ended');
	});
});

describe('createSession: server and channel edge cases', () => {
	it('ends when the server sends session.closed unasked', async () => {
		const { dc, events, session, env } = await startedSession();
		dc.receive({ type: 'session.closed', usage: { total_tokens: 1 } });
		expect(session.state).toBe('ended');
		expect(events.slice(-2)).toEqual([
			{ type: 'closed', usage: { total_tokens: 1 } },
			{ type: 'ended', reason: 'dropped', detail: 'closed by the server' }
		]);
		expect(env.track.stopped).toBe(true);
	});

	it('finishes closing at once when the connection fails meanwhile', async () => {
		const { session, env } = await startedSession();
		const closed = session.close();
		env.pc.setConnectionState('failed');
		await closed;
		expect(session.state).toBe('ended');
		expect(env.clock.pending).toBe(0);
	});

	it('sends neither function-result event when the channel is closed', async () => {
		const { session, dc } = await startedSession();
		dc.readyState = 'closing';
		expect(session.sendFunctionResult('c', 'x')).toBe(false);
		expect(dc.sent).toEqual([]);
	});

	it('redacts secrets echoed in API error messages', async () => {
		const fake = ['github', 'pat', 'ABCDEFGHIJKLMNOP9876'].join('_');
		const env = fakeEnv(
			() =>
				new Response(JSON.stringify({ error: { message: `bad header Bearer ${fake}` } }), {
					status: 400
				})
		);
		const err = await createSession(options, env.deps)
			.start()
			.catch((e: unknown) => e);
		expect((err as LiveError).message).not.toContain(fake);
		expect((err as LiveError).message).toContain('github_pat_…9876');
	});
});

describe('createSession: close() during the last steps of start()', () => {
	it('resolves when setRemoteDescription rejects after close', async () => {
		const env = fakeEnv();
		const remote = deferred<void>();
		env.pc.setRemoteDescription = () => remote.promise;
		const session = createSession(options, env.deps);
		const started = session.start();
		await flush();
		await flush();
		await session.close();
		remote.reject(new Error('InvalidStateError: closed'));
		await expect(started).resolves.toBeUndefined();
	});

	it('resolves when reading the aborted response body fails', async () => {
		const env = fakeEnv();
		const body = deferred<string>();
		env.deps = {
			...env.deps,
			fetch: () => Promise.resolve({ ok: true, status: 201, text: () => body.promise } as Response)
		};
		const session = createSession(options, env.deps);
		const started = session.start();
		await flush();
		await session.close();
		body.reject(new DOMException('The operation was aborted.', 'AbortError'));
		await expect(started).resolves.toBeUndefined();
	});

	it('resolves when the mic is denied after close', async () => {
		const env = fakeEnv();
		const mic = deferred<MediaStream>();
		env.deps = { ...env.deps, getUserMedia: () => mic.promise };
		const session = createSession(options, env.deps);
		const started = session.start();
		await session.close();
		mic.reject(new Error('Permission denied'));
		await expect(started).resolves.toBeUndefined();
	});

	it('reports a throwing dc.send as not sent', async () => {
		const { session, dc } = await startedSession();
		dc.send = () => {
			throw new Error('send queue full');
		};
		expect(session.send({ type: 'x' })).toBe(false);
	});
});

describe('createSession: mute', () => {
	it('disables and re-enables the mic track without touching the data channel', async () => {
		const { env, session, dc } = await startedSession();
		expect(session.muted).toBe(false);
		session.setMuted(true);
		expect(session.muted).toBe(true);
		expect(env.track.enabled).toBe(false);
		session.setMuted(false);
		expect(env.track.enabled).toBe(true);
		expect(dc.sent).toEqual([]);
		expect(session.state).toBe('live');
	});

	it('starts the track muted when muted before the mic arrives', async () => {
		const env = fakeEnv();
		const session = createSession(options, env.deps);
		session.setMuted(true);
		await session.start();
		expect(env.track.enabled).toBe(false);
	});

	it('is harmless after the session ended', async () => {
		const { env, session } = await startedSession();
		env.pc.setConnectionState('failed');
		expect(session.state).toBe('ended');
		expect(() => session.setMuted(true)).not.toThrow();
	});
});
