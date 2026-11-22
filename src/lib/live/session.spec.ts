import { describe, expect, it } from 'vitest';
import { fakeEnv } from './fakes';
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
