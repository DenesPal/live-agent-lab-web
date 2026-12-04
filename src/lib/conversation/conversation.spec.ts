import { describe, expect, it } from 'vitest';
import { createSession } from '#lib/live/session.ts';
import { fakeEnv, type FakeEnv } from '#lib/live/fakes.ts';
import { createMemoryStore } from '#lib/store/memory.ts';
import {
	DEFAULT_SETTINGS,
	defaultProject,
	type Store,
	type TranscriptFragment
} from '#lib/store/index.ts';
import { ConversationRecorder, type RecorderDeps, type RecorderSnapshot } from './recorder';
import { TranscriptBuilder, groupTurns, titleFrom } from './transcript';
import { delegationTimelines } from './timeline';
import { createFragmentWriter } from './writer';
import { GATE_SETTLE_MS } from './response-gate';
import { adoptOrphans, repairUnfinished } from './repair';
import { appendNote } from '#lib/memory.ts';
import { createRegistry } from '#lib/tools/registry.ts';
import { saveMemoryTool } from '#lib/tools/save-memory.ts';
import { endSessionTool } from '#lib/tools/end-session.ts';

const settings = { ...DEFAULT_SETTINGS, openaiKey: 'test-key' };
const project = {
	...defaultProject(),
	id: 'p1',
	name: 'Launch',
	conversationLanguage: 'Hungarian'
};

describe('TranscriptBuilder', () => {
	it('extends the open utterance and starts a new one on speaker change', () => {
		const t = new TranscriptBuilder('c', 1000);
		t.applyDelta('user', 'Hel', 1100);
		t.applyDelta('user', 'lo', 1200);
		t.applyDelta('assistant', 'Hi', 1300);
		t.applyDelta('assistant', ' there', 1400);
		t.applyDelta('user', 'Next', 1500);
		expect(t.fragments.map((f) => [f.seq, f.speaker, f.text, f.startMs, f.endMs])).toEqual([
			[0, 'user', 'Hello', 100, 200],
			[1, 'assistant', 'Hi there', 300, 400],
			[2, 'user', 'Next', 500, 500]
		]);
	});

	it('replaces updated fragments with new objects', () => {
		const t = new TranscriptBuilder('c', 0);
		const first = t.applyDelta('user', 'a', 0);
		const second = t.applyDelta('user', 'b', 1);
		expect(second).not.toBe(first);
		expect(first.text).toBe('a');
		expect(t.fragments[0]).toBe(second);
	});

	it('closeTurns starts fresh utterances', () => {
		const t = new TranscriptBuilder('c', 0);
		t.applyDelta('assistant', 'a', 0);
		t.closeTurns();
		t.applyDelta('assistant', 'b', 1);
		expect(t.fragments).toHaveLength(2);
	});
});

describe('groupTurns', () => {
	const f = (seq: number, speaker: TranscriptFragment['speaker'], text: string) => ({
		conversationId: 'c',
		seq,
		speaker,
		startMs: seq * 1000,
		endMs: 0,
		text
	});
	it('joins an answer a tool call split, whether or not the pieces carry the space', () => {
		expect(
			groupTurns([
				f(0, 'user', 'Show it'),
				f(1, 'assistant', 'Let me look. '),
				f(2, 'assistant', 'Here it is.'),
				f(3, 'assistant', ' Anything else?'),
				f(4, 'user', 'No'),
				f(5, 'assistant', 'Bye')
			])
		).toEqual([
			{ seq: 0, speaker: 'user', text: 'Show it', startMs: 0 },
			{
				seq: 1,
				speaker: 'assistant',
				text: 'Let me look. Here it is. Anything else?',
				startMs: 1000
			},
			{ seq: 4, speaker: 'user', text: 'No', startMs: 4000 },
			{ seq: 5, speaker: 'assistant', text: 'Bye', startMs: 5000 }
		]);
	});
	it('joins the user’s pieces too, but never across speakers', () => {
		expect(
			groupTurns([
				f(0, 'user', 'Open issue 5'),
				f(1, 'user', 'and issue 6'),
				f(2, 'assistant', 'Ok')
			])
		).toEqual([
			{ seq: 0, speaker: 'user', text: 'Open issue 5 and issue 6', startMs: 0 },
			{ seq: 2, speaker: 'assistant', text: 'Ok', startMs: 2000 }
		]);
	});
	it('keeps the first fragment’s seq as more words arrive, and does not change its input', () => {
		const input = [f(3, 'assistant', 'One'), f(4, 'assistant', 'two')];
		expect(groupTurns(input)[0]).toMatchObject({ seq: 3, text: 'One two' });
		expect(input[0].text).toBe('One');
	});
	it('does not add a gap for a piece that is only whitespace', () => {
		expect(groupTurns([f(0, 'assistant', 'One'), f(1, 'assistant', '  ')])[0].text).toBe('One');
	});
});

describe('titleFrom', () => {
	const f = (speaker: TranscriptFragment['speaker'], text: string, seq = 0) => ({
		conversationId: 'c',
		seq,
		speaker,
		startMs: 0,
		endMs: 0,
		text
	});
	it('uses the first user words, truncated', () => {
		expect(titleFrom([f('assistant', 'Hi'), f('user', '  plan   the   launch ', 1)])).toBe(
			'plan the launch'
		);
		expect(titleFrom([f('user', 'x'.repeat(80))], 10)).toBe('xxxxxxxxx…');
		expect(titleFrom([f('assistant', 'Hi')])).toBeUndefined();
	});
});

describe('createFragmentWriter', () => {
	it('coalesces updates and keeps the latest text', async () => {
		const saved: string[] = [];
		const base = createMemoryStore();
		const store: Store = {
			...base,
			saveFragment: async (fr) => {
				saved.push(fr.text);
				await base.saveFragment(fr);
			}
		};
		const w = createFragmentWriter(store);
		const fr = (text: string) => ({
			conversationId: 'c',
			seq: 0,
			speaker: 'user' as const,
			startMs: 0,
			endMs: 0,
			text
		});
		w.write(fr('a'));
		w.write(fr('ab'));
		w.write(fr('abc'));
		await w.flush();
		expect(saved.at(-1)).toBe('abc');
		expect(saved.length).toBeLessThanOrEqual(2);
		expect((await base.listFragments('c'))[0].text).toBe('abc');
	});

	it('reports errors and keeps going', async () => {
		const errors: unknown[] = [];
		const store: Store = {
			...createMemoryStore(),
			saveFragment: () => Promise.reject(new Error('quota'))
		};
		const w = createFragmentWriter(store, (e) => errors.push(e));
		w.write({ conversationId: 'c', seq: 0, speaker: 'user', startMs: 0, endMs: 0, text: 'a' });
		await w.flush();
		expect(errors).toHaveLength(1);
	});
});

function setup(env: FakeEnv = fakeEnv()) {
	const store = createMemoryStore();
	let clock = 10_000;
	let ids = 0;
	const snapshots: RecorderSnapshot[] = [];
	const held = new Set<string>();
	const deps: RecorderDeps = {
		store,
		createSession: (options) => createSession(options, env.deps),
		now: () => clock,
		newId: () => `conv_${++ids}`,
		lock: (id) => {
			held.add(id);
			return Promise.resolve(() => held.delete(id));
		}
	};
	const recorder = new ConversationRecorder(deps, (s) => snapshots.push(s));
	return {
		env,
		store,
		deps,
		recorder,
		snapshots,
		held,
		last: () => snapshots.at(-1)!,
		tick: (ms: number) => (clock += ms),
		dc: () => env.pc.channels[0]
	};
}

async function live() {
	const t = setup();
	await t.recorder.start(settings, project);
	t.dc().open();
	t.dc().receive({ type: 'session.started', session: { id: 's' } });
	return t;
}

describe('ConversationRecorder', () => {
	it('puts an activity line between the words before and after it', async () => {
		const t = await live();
		t.dc().receive({ type: 'session.output_transcript.delta', delta: "Sure, I'll note that." });
		t.tick(100);
		t.dc().receive({
			type: 'response.event',
			event: {
				type: 'response.output_item.added',
				item: { type: 'mcp_call', id: 'm1', server_label: 'github', name: 'x' }
			}
		});
		t.tick(100);
		t.dc().receive({ type: 'session.output_transcript.delta', delta: 'Done.' });
		expect(t.last().fragments.map((f) => f.text)).toEqual(["Sure, I'll note that.", 'Done.']);
		expect(t.last().toolCalls[0].startMs).toBeGreaterThan(t.last().fragments[0].startMs);
		expect(t.last().toolCalls[0].startMs).toBeLessThan(t.last().fragments[1].startMs);
	});

	it('stores a delegation’s times with the conversation, so a past one shows its timeline (#157)', async () => {
		const t = await live();
		const dc = t.dc();
		const backend = (type: string, item: object) =>
			dc.receive({ type: 'response.event', delegation_id: 'd1', event: { type, item } });
		t.tick(1_000);
		dc.receive({ type: 'session.input_transcript.delta', delta: 'Look it up' });
		t.tick(500);
		dc.receive({
			type: 'session.delegation.created',
			offset_ms: 1_300,
			delegation: { id: 'd1', type: 'delegation', target: 'responses' }
		});
		t.tick(700);
		dc.receive({ type: 'session.output_transcript.delta', delta: 'One moment.' });
		t.tick(1_000);
		const search = { type: 'web_search_call', id: 'ws1', action: { type: 'search', query: 'x' } };
		backend('response.output_item.added', search);
		t.tick(2_000);
		backend('response.output_item.done', { ...search, status: 'completed' });
		t.tick(500);
		backend('response.output_item.done', {
			type: 'message',
			id: 'msg1',
			role: 'assistant',
			content: [{ type: 'output_text', text: 'Here it is.' }]
		});
		t.tick(800);
		dc.receive({ type: 'session.output_transcript.delta', delta: 'Here it is.' });
		const stopping = t.recorder.stop();
		await new Promise((r) => setTimeout(r, 0));
		dc.receive({ type: 'session.closed' });
		await stopping;

		// What a past conversation reads back from the store.
		const calls = await t.store.listToolCalls('conv_1');
		const reply = calls.find((c) => c.name === 'reasoning.reply')!;
		const timeline = delegationTimelines(calls).get(reply.callId)!;
		expect(timeline.steps.map((s) => [s.label, s.atMs, s.tookMs])).toEqual([
			['Your last words arrived', -500, undefined],
			['Handed to the reasoning model', 0, undefined],
			['Voice began speaking', 700, undefined],
			[expect.stringContaining('web') as unknown as string, 1_700, 2_000],
			['Reasoning model replied', 4_200, undefined],
			['Voice began the answer', 5_000, undefined]
		]);
		expect(timeline).toMatchObject({ startMs: 1_500, replyMs: 4_200, voiceMs: 5_000 });
	});

	it('does not send a tool result after Stop, but still records it', async () => {
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		const t = setup();
		const recorder = new ConversationRecorder(
			{
				...t.deps,
				tools: (p) =>
					createRegistry([
						saveMemoryTool({
							projectId: p.id,
							append: async (scope, text) => {
								await gate;
								await t.store.updateMemory(scope, (b) => appendNote(b, text), 1);
							}
						})
					])
			},
			(s) => t.snapshots.push(s)
		);
		await recorder.start(settings, project);
		t.dc().open();
		t.dc().receive({ type: 'session.started' });
		t.dc().receive({ type: 'session.input_transcript.delta', delta: 'Remember X' });
		t.dc().receive({
			type: 'response.event',
			event: {
				type: 'response.output_item.done',
				item: {
					type: 'function_call',
					call_id: 'call_1',
					name: 'save_memory',
					arguments: '{"scope":"project","text":"X"}'
				}
			}
		});
		const stopping = recorder.stop();
		release();
		await new Promise((r) => setTimeout(r, 0));
		t.dc().receive({ type: 'session.closed' });
		await stopping;
		expect(t.dc().sent.map((e) => e.type)).toEqual(['session.close']);
		expect((await t.store.getMemory(project.id)).body).toBe('- X\n');
		expect(t.last().toolCalls).toMatchObject([{ status: 'done' }]);
	});

	it('gives up on a tool that never finishes when the session ends', async () => {
		const t = setup();
		const recorder = new ConversationRecorder(
			{
				...t.deps,
				sleep: () => Promise.resolve(),
				tools: (p) =>
					createRegistry([saveMemoryTool({ projectId: p.id, append: () => new Promise(() => {}) })])
			},
			(s) => t.snapshots.push(s)
		);
		await recorder.start(settings, project);
		t.dc().open();
		t.dc().receive({ type: 'session.started' });
		t.dc().receive({ type: 'session.input_transcript.delta', delta: 'Remember X' });
		t.dc().receive({
			type: 'response.event',
			event: {
				type: 'response.output_item.done',
				item: {
					type: 'function_call',
					call_id: 'c',
					name: 'save_memory',
					arguments: '{"scope":"project","text":"X"}'
				}
			}
		});
		const stopping = recorder.stop();
		t.dc().receive({ type: 'session.closed' });
		await stopping;
		expect(t.last().status).toBe('ended');
		expect(t.last().toolCalls).toMatchObject([{ status: 'error' }]);
		expect(t.held.size).toBe(0);
	});

	it('runs save_memory from a backend call and stores the activity', async () => {
		const t = setup();
		const recorder = new ConversationRecorder(
			{
				...t.deps,
				tools: (p) =>
					createRegistry([
						saveMemoryTool({
							projectId: p.id,
							append: (scope, text) =>
								t.store.updateMemory(scope, (body) => appendNote(body, text), 1)
						})
					])
			},
			(s) => t.snapshots.push(s)
		);
		await recorder.start(settings, project);
		t.dc().open();
		t.dc().receive({ type: 'session.started' });
		const body = JSON.parse(t.env.requests[0].init?.body as string) as {
			session: { instructions: string; delegation: { responses: { tools: { name: string }[] } } };
		};
		expect(body.session.delegation.responses.tools.map((x) => x.name)).toEqual(['save_memory']);
		expect(body.session.instructions).toContain('save_memory');

		t.dc().receive({
			type: 'session.input_transcript.delta',
			delta: 'Remember that we use SvelteKit'
		});
		const item = {
			type: 'function_call',
			call_id: 'call_1',
			name: 'save_memory',
			arguments: JSON.stringify({ scope: 'project', text: 'We use SvelteKit' })
		};
		t.dc().receive({
			type: 'response.event',
			delegation_id: 'item_1',
			event: { type: 'response.output_item.done', item }
		});
		// Let the tool finish before Stop (a result sent after close is dropped).
		await new Promise((r) => setTimeout(r, 0));
		const stopping = recorder.stop();
		t.dc().receive({ type: 'session.closed' });
		await stopping;

		expect((await t.store.getMemory(project.id)).body).toBe('- We use SvelteKit\n');
		const sent = t.dc().sent.map((e) => e.type);
		expect(sent).toEqual(['response.item.create', 'response.create', 'session.close']);
		expect(t.dc().sent[0]).toMatchObject({
			item: { type: 'function_call_output', call_id: 'call_1' }
		});
		expect(t.last().toolCalls).toMatchObject([
			{ status: 'done', label: 'Saved to project memory: We use SvelteKit' }
		]);
		expect(await t.store.listToolCalls('conv_1')).toMatchObject([
			{ name: 'save_memory', status: 'done', args: { scope: 'project' } }
		]);
	});

	it('starts without memory when it cannot be read', async () => {
		const t = setup();
		const warnings: string[] = [];
		t.store.getMemory = () => Promise.reject(new Error('disk on fire'));
		const recorder = new ConversationRecorder({ ...t.deps, warn: (m) => warnings.push(m) }, (s) =>
			t.snapshots.push(s)
		);
		await recorder.start(settings, project);
		expect(t.env.requests).toHaveLength(1);
		expect(warnings.join('\n')).toContain('disk on fire');
	});

	it('creates no session when Stop lands while memory loads', async () => {
		const t = setup();
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		const getMemory = t.store.getMemory.bind(t.store);
		t.store.getMemory = async (scope) => {
			await gate;
			return getMemory(scope);
		};
		const starting = t.recorder.start(settings, project);
		await Promise.resolve();
		await t.recorder.stop();
		release();
		await starting;
		expect(t.env.requests).toHaveLength(0);
		expect(t.last().status).toBe('ended');
		expect(await t.store.listConversations()).toEqual([]);
		expect(t.held.size).toBe(0);
	});

	it('fails cleanly when the tools cannot be prepared', async () => {
		const t = setup();
		const recorder = new ConversationRecorder(
			{
				...t.deps,
				tools: () => {
					throw new Error('no token');
				}
			},
			(s) => t.snapshots.push(s)
		);
		await recorder.start(settings, project);
		expect(t.last()).toMatchObject({ status: 'error' });
		expect(t.last().error).toContain('no token');
		expect(await t.store.listConversations()).toEqual([]);
		expect(t.held.size).toBe(0);
	});

	it('starts the session with global and project memory and the last summary', async () => {
		const t = setup();
		await t.store.saveMemory({ scope: 'global', body: '- Prefers short answers', updatedAt: 1 });
		await t.store.saveMemory({ scope: project.id, body: '- Launch on Friday', updatedAt: 1 });
		await t.store.saveConversation({
			id: 'old',
			projectId: project.id,
			startedAt: 1,
			endedAt: 2,
			summary: 'We cut the export feature.'
		});
		await t.recorder.start(settings, project);
		const body = JSON.parse(t.env.requests[0].init?.body as string) as {
			session: { instructions: string; delegation: { responses: { instructions: string } } };
		};
		const backend = body.session.delegation.responses.instructions;
		expect(backend).toContain('- Prefers short answers');
		expect(backend).toContain('- Launch on Friday');
		expect(body.session.instructions).toContain('We cut the export feature.');
	});

	it('holds the conversation lock while the session runs', async () => {
		const t = await live();
		expect([...t.held]).toEqual(['conv_1']);
		t.dc().receive({ type: 'session.input_transcript.delta', delta: 'Hi' });
		const stopping = t.recorder.stop();
		t.dc().receive({ type: 'session.closed' });
		await stopping;
		expect(t.held.size).toBe(0);
	});

	it('releases the lock when the session fails', async () => {
		const t = setup(
			fakeEnv(() => new Response('{"error":{"message":"bad key"}}', { status: 401 }))
		);
		await t.recorder.start(settings, project);
		expect(t.last().status).toBe('error');
		expect(t.held.size).toBe(0);
	});

	it('clears an earlier error on the record when stopped normally', async () => {
		const t = await live();
		t.dc().receive({ type: 'session.input_transcript.delta', delta: 'Hi' });
		await t.store.updateConversation('conv_1', { error: 'stale' });
		const stopping = t.recorder.stop();
		t.dc().receive({ type: 'session.closed' });
		await stopping;
		expect((await t.store.getConversation('conv_1'))?.error).toBeUndefined();
	});

	it('creates the conversation on start and goes live on session.started', async () => {
		const t = setup();
		const starting = t.recorder.start(settings, project);
		expect(t.last().status).toBe('connecting');
		await starting;
		expect((await t.store.listConversations()).map((c) => c.id)).toEqual(['conv_1']);
		t.dc().open();
		t.dc().receive({ type: 'session.started' });
		expect(t.last().status).toBe('live');
		const body = JSON.parse(t.env.requests[0].init?.body as string) as {
			session: { model: string };
		};
		expect(body.session.model).toBe(settings.voiceModel);
		expect((await t.store.getConversation('conv_1'))?.projectId).toBe('p1');
		// Project override reaches the session config.
		expect(JSON.stringify(body.session)).toContain('Speak Hungarian');
	});

	it('posts a set voice as session.audio.output.voice (#39)', async () => {
		const t = setup();
		await t.recorder.start({ ...settings, voice: 'marin' }, project);
		const body = JSON.parse(t.env.requests[0].init?.body as string) as {
			session: Record<string, unknown>;
		};
		expect(body.session.audio).toEqual({ output: { voice: 'marin' } });
		expect(body.session).not.toHaveProperty('voice');
	});

	it('posts no voice field when none is set (provider default)', async () => {
		const t = setup();
		await t.recorder.start(settings, project);
		const body = JSON.parse(t.env.requests[0].init?.body as string) as {
			session: Record<string, unknown>;
		};
		expect(body.session).not.toHaveProperty('audio');
		expect(body.session).not.toHaveProperty('voice');
	});

	it('streams the transcript into snapshots and the store', async () => {
		const t = await live();
		t.tick(500);
		t.dc().receive({ type: 'session.input_transcript.delta', delta: 'Plan ' });
		t.dc().receive({ type: 'session.input_transcript.delta', delta: 'the launch' });
		t.tick(500);
		t.dc().receive({ type: 'session.output_transcript.delta', delta: 'Sure.' });
		expect(t.last().fragments.map((f) => [f.speaker, f.text])).toEqual([
			['user', 'Plan the launch'],
			['assistant', 'Sure.']
		]);
		const stopping = t.recorder.stop();
		expect(t.last().status).toBe('closing');
		t.dc().receive({ type: 'session.closed', usage: { total_tokens: 42 } });
		await stopping;

		expect(t.last().status).toBe('ended');
		const [saved] = await t.store.listConversations();
		expect(saved).toMatchObject({
			id: 'conv_1',
			endReason: 'stopped',
			title: 'Plan the launch',
			usage: { total_tokens: 42 }
		});
		expect(saved.endedAt).toBeGreaterThan(saved.startedAt);
		expect((await t.store.listFragments('conv_1')).map((f) => f.text)).toEqual([
			'Plan the launch',
			'Sure.'
		]);
	});

	it('keeps the transcript when the connection drops', async () => {
		const t = await live();
		t.dc().receive({ type: 'session.output_transcript.delta', delta: 'Hello' });
		t.env.pc.setConnectionState('failed');
		await t.recorder.stop();
		expect(t.last().status).toBe('ended');
		expect(t.last().error).toMatch(/Connection lost/);
		const [saved] = await t.store.listConversations();
		expect(saved.endReason).toBe('dropped');
		expect(await t.store.listFragments(saved.id)).toHaveLength(1);
	});

	it('shows API errors and leaves no empty conversation', async () => {
		const env = fakeEnv(
			() => new Response('{"error":{"message":"Incorrect API key"}}', { status: 401 })
		);
		const t = setup(env);
		await t.recorder.start(settings, project);
		expect(t.last()).toMatchObject({ status: 'error', error: 'HTTP 401: Incorrect API key' });
		expect(await t.store.listConversations()).toEqual([]);
	});

	it('drops a conversation where nothing was said', async () => {
		const t = await live();
		const stopping = t.recorder.stop();
		t.dc().receive({ type: 'session.closed' });
		await stopping;
		expect(t.last().status).toBe('ended');
		expect(await t.store.listConversations()).toEqual([]);
	});

	it('keeps the latest usage when session.closed has none', async () => {
		const t = await live();
		t.dc().receive({ type: 'session.input_transcript.delta', delta: 'Hi' });
		t.dc().receive({ type: 'session.usage.updated', usage: { total_tokens: 7 } });
		const stopping = t.recorder.stop();
		t.dc().receive({ type: 'session.closed' });
		await stopping;
		expect((await t.store.listConversations())[0].usage).toEqual({ total_tokens: 7 });
	});

	it('records the voice model and saves usage as it arrives (#88)', async () => {
		const t = await live();
		expect(await t.store.getConversation('conv_1')).toMatchObject({
			voiceModel: settings.voiceModel,
			backendUsage: []
		});
		t.dc().receive({ type: 'session.input_transcript.delta', delta: 'Hi' });
		t.dc().receive({
			type: 'session.usage.updated',
			usage: { active_seconds: 60, paused_seconds: 0, seconds: 60 }
		});
		const done = (id: string, model?: string) => ({
			type: 'response.event',
			delegation_id: 'item_1',
			event: {
				type: 'response.completed',
				response: {
					id,
					...(model && { model }),
					usage: {
						input_tokens: 1000,
						input_tokens_details: { cached_tokens: 800 },
						output_tokens: 50,
						output_tokens_details: { reasoning_tokens: 20 }
					},
					tool_usage: { web_search: { num_requests: 1 } }
				}
			}
		});
		t.dc().receive(done('resp_1', 'gpt-6.1-terra'));
		// The same response reported twice counts once.
		t.dc().receive(done('resp_1', 'gpt-6.1-terra'));
		// Without a model in the reply, the reasoning setting names it.
		t.dc().receive(done('resp_2'));
		// Events that don't end a response are ignored.
		t.dc().receive({
			type: 'response.event',
			event: { type: 'response.created', response: { id: 'resp_3', usage: null } }
		});
		// Saved before the end, so a closed tab keeps it.
		await Promise.resolve();
		await new Promise((r) => setTimeout(r, 0));
		const during = await t.store.getConversation('conv_1');
		expect(during?.usage).toEqual({ active_seconds: 60, paused_seconds: 0, seconds: 60 });
		expect(during?.backendUsage?.map((u) => [u.model, u.requests])).toEqual([
			['gpt-6.1-terra', 1],
			[settings.reasoningModel, 1]
		]);

		const stopping = t.recorder.stop();
		t.dc().receive({ type: 'session.closed', usage: { active_seconds: 90, seconds: 90 } });
		await stopping;
		const saved = await t.store.getConversation('conv_1');
		expect(saved?.usage).toEqual({ active_seconds: 90, seconds: 90 });
		expect(saved?.backendUsage).toEqual([
			{
				model: 'gpt-6.1-terra',
				requests: 1,
				inputTokens: 1000,
				cachedInputTokens: 800,
				outputTokens: 50,
				reasoningTokens: 20,
				webSearchCalls: 1
			},
			{
				model: settings.reasoningModel,
				requests: 1,
				inputTokens: 1000,
				cachedInputTokens: 800,
				outputTokens: 50,
				reasoningTokens: 20,
				webSearchCalls: 1
			}
		]);
	});

	it('saves the usage of session.closed at once, and the model the server runs (#88)', async () => {
		const t = setup();
		await t.recorder.start(settings, project);
		t.dc().open();
		t.dc().receive({ type: 'session.started', session: { id: 's', model: 'gpt-live-1.2' } });
		t.dc().receive({ type: 'session.input_transcript.delta', delta: 'Hi' });
		void t.recorder.stop();
		t.dc().receive({ type: 'session.closed', usage: { seconds: 42 } });
		await new Promise((r) => setTimeout(r, 0));
		// Before the end save, which waits for tools first.
		expect(await t.store.getConversation('conv_1')).toMatchObject({
			usage: { seconds: 42 },
			voiceModel: 'gpt-live-1.2'
		});
	});

	it('adds the session to the global totals once, when it ends (#124)', async () => {
		const t = await live();
		t.dc().receive({ type: 'session.input_transcript.delta', delta: 'Hi' });
		t.dc().receive({
			type: 'response.event',
			delegation_id: 'item_1',
			event: {
				type: 'response.completed',
				response: {
					id: 'r1',
					model: 'gpt-6.1-terra',
					usage: { input_tokens: 1000, output_tokens: 50 }
				}
			}
		});
		expect((await t.store.getUsageTotals()).conversations).toBe(0);
		const stopping = t.recorder.stop();
		t.dc().receive({
			type: 'session.closed',
			usage: { active_seconds: 90, paused_seconds: 30, seconds: 120 }
		});
		await stopping;
		const totals = await t.store.getUsageTotals();
		expect(totals.conversations).toBe(1);
		expect(totals.voice).toEqual([
			{ model: settings.voiceModel, sessions: 1, activeSeconds: 90, standbySeconds: 30 }
		]);
		expect(totals.reasoning.map((u) => [u.model, u.inputTokens])).toEqual([
			['gpt-6.1-terra', 1000]
		]);
		expect((await t.store.getConversation('conv_1'))?.usageCounted).toBe(true);
	});

	it('counts the billed seconds of a session that said nothing, without a conversation (#124)', async () => {
		const t = await live();
		t.dc().receive({ type: 'session.usage.updated', usage: { active_seconds: 15, seconds: 15 } });
		const stopping = t.recorder.stop();
		t.dc().receive({ type: 'session.closed' });
		await stopping;
		expect(await t.store.listConversations()).toEqual([]);
		const totals = await t.store.getUsageTotals();
		expect(totals.conversations).toBe(0);
		expect(totals.voice).toMatchObject([{ sessions: 1, activeSeconds: 15 }]);
	});

	it('does not bring back a conversation deleted while usage arrives (#88)', async () => {
		const t = await live();
		t.dc().receive({ type: 'session.input_transcript.delta', delta: 'Hi' });
		await t.store.deleteConversation('conv_1');
		t.dc().receive({ type: 'session.usage.updated', usage: { seconds: 5 } });
		await new Promise((r) => setTimeout(r, 0));
		expect(await t.store.getConversation('conv_1')).toBeUndefined();
	});

	it('can only start once', async () => {
		const t = await live();
		await expect(t.recorder.start(settings, project)).rejects.toThrow(/already started/);
	});
});

describe('ConversationRecorder: early failures', () => {
	it('shows an error when the first save fails, and stays stoppable', async () => {
		const env = fakeEnv();
		const base = createMemoryStore();
		const store: Store = {
			...base,
			saveConversation: () => Promise.reject(new Error('QuotaExceededError'))
		};
		const snapshots: RecorderSnapshot[] = [];
		const recorder = new ConversationRecorder(
			{
				store,
				createSession: (o) => createSession(o, env.deps),
				now: () => 1,
				newId: () => 'c1'
			},
			(s) => snapshots.push(s)
		);
		await recorder.start(settings, project);
		expect(snapshots.at(-1)).toMatchObject({ status: 'error' });
		expect(snapshots.at(-1)?.error).toMatch(/Could not save the conversation: QuotaExceededError/);
		expect(env.requests).toHaveLength(0);
	});

	it('honours Stop pressed during the first save', async () => {
		const env = fakeEnv();
		const base = createMemoryStore();
		let release!: () => void;
		const store: Store = {
			...base,
			saveConversation: async (c) => {
				await new Promise<void>((r) => (release = r));
				await base.saveConversation(c);
			}
		};
		const snapshots: RecorderSnapshot[] = [];
		const recorder = new ConversationRecorder(
			{ store, createSession: (o) => createSession(o, env.deps), now: () => 1, newId: () => 'c1' },
			(s) => snapshots.push(s)
		);
		const starting = recorder.start(settings, project);
		await Promise.resolve();
		await recorder.stop();
		expect(snapshots.at(-1)?.status).toBe('closing');
		release();
		await starting;
		expect(snapshots.at(-1)?.status).toBe('ended');
		expect(env.requests).toHaveLength(0);
		expect(await base.listConversations()).toEqual([]);
	});

	it('clears a stale server error after a normal stop', async () => {
		const t = await live();
		t.dc().receive({ type: 'session.input_transcript.delta', delta: 'Hi' });
		t.dc().receive({ type: 'error', error: { message: 'rate limited, retrying' } });
		expect(t.last().error).toBe('rate limited, retrying');
		const stopping = t.recorder.stop();
		t.dc().receive({ type: 'session.closed' });
		await stopping;
		expect(t.last()).toMatchObject({ status: 'ended', error: undefined });
	});
});

describe('repairUnfinished', () => {
	it('deletes empty unfinished conversations and marks the rest dropped', async () => {
		const store = createMemoryStore();
		await store.saveConversation({ id: 'empty', projectId: 'p', startedAt: 100 });
		await store.saveConversation({ id: 'talked', projectId: 'p', startedAt: 200 });
		await store.saveConversation({ id: 'done', projectId: 'p', startedAt: 300, endedAt: 400 });
		await store.saveFragment({
			conversationId: 'talked',
			seq: 0,
			speaker: 'user',
			startMs: 0,
			endMs: 5000,
			text: 'Plan the beta'
		});
		expect(await repairUnfinished(store, 1_000_000)).toBe(2);
		expect((await store.listConversations()).map((c) => c.id)).toEqual(['done', 'talked']);
		expect(await store.getConversation('talked')).toMatchObject({
			endedAt: 5200,
			endReason: 'dropped',
			title: 'Plan the beta',
			summaryPending: true
		});
		// Only conversations repaired now wait for a summary.
		expect((await store.getConversation('done'))?.summaryPending).toBeUndefined();
	});

	it('keeps a cut-off conversation where the user only typed, titled from it (#117)', async () => {
		const store = createMemoryStore();
		await store.saveConversation({ id: 'typed', projectId: 'p', startedAt: 100 });
		await store.saveToolCall({
			conversationId: 'typed',
			callId: 'user-input-1',
			name: 'user.input',
			kind: 'function',
			args: { text: 'Look at   this log', images: [] },
			status: 'done',
			label: 'You sent text',
			startMs: 3000,
			endMs: 3000
		});
		expect(await repairUnfinished(store, 1_000_000)).toBe(1);
		expect(await store.getConversation('typed')).toMatchObject({
			endedAt: 3100,
			endReason: 'dropped',
			title: 'Look at this log',
			summaryPending: true
		});
	});

	it('ends a cut-off conversation at input typed after the last words (#117)', async () => {
		const store = createMemoryStore();
		await store.saveConversation({ id: 'both', projectId: 'p', startedAt: 100 });
		await store.saveFragment({
			conversationId: 'both',
			seq: 0,
			speaker: 'user',
			startMs: 0,
			endMs: 1000,
			text: 'Plan the beta'
		});
		await store.saveToolCall({
			conversationId: 'both',
			callId: 'user-input-1',
			name: 'user.input',
			kind: 'function',
			args: { text: 'release/2026-12', images: [] },
			status: 'done',
			label: 'You sent text',
			startMs: 60_000,
			endMs: 60_000
		});
		await repairUnfinished(store, 1_000_000);
		expect(await store.getConversation('both')).toMatchObject({
			endedAt: 60_100,
			title: 'Plan the beta'
		});
	});

	it('counts the usage a cut-off conversation had saved, once (#124)', async () => {
		const store = createMemoryStore();
		await store.saveConversation({
			id: 'c',
			projectId: 'p',
			startedAt: 100,
			voiceModel: 'gpt-live-1.1',
			usage: { active_seconds: 30, seconds: 30 },
			backendUsage: []
		});
		await store.saveFragment({
			conversationId: 'c',
			seq: 0,
			speaker: 'user',
			startMs: 0,
			endMs: 900,
			text: 'hi'
		});
		await repairUnfinished(store, 1_000_000);
		await repairUnfinished(store, 2_000_000);
		const totals = await store.getUsageTotals();
		expect(totals.conversations).toBe(1);
		expect(totals.voice).toMatchObject([{ activeSeconds: 30 }]);
	});

	it('counts the billed seconds of an empty cut-off session before deleting it (#124)', async () => {
		const store = createMemoryStore();
		await store.saveConversation({
			id: 'silent',
			projectId: 'p',
			startedAt: 100,
			voiceModel: 'gpt-live-1.1',
			usage: { active_seconds: 15, seconds: 15 }
		});
		await repairUnfinished(store, 1_000_000);
		expect(await store.getConversation('silent')).toBeUndefined();
		const totals = await store.getUsageTotals();
		expect(totals.conversations).toBe(0);
		expect(totals.voice).toMatchObject([{ activeSeconds: 15 }]);
	});

	it('leaves a conversation for the next startup when its usage could not be counted (#124)', async () => {
		const base = createMemoryStore();
		let failing = true;
		const store: Store = {
			...base,
			addUsageTotals: (...args) =>
				failing ? Promise.reject(new Error('QuotaExceededError')) : base.addUsageTotals(...args)
		};
		await store.saveConversation({
			id: 'silent',
			projectId: 'p',
			startedAt: 1,
			voiceModel: 'gpt-live-1.1',
			usage: { active_seconds: 15, seconds: 15 }
		});
		expect(await repairUnfinished(store, 1_000_000)).toBe(0);
		expect(await store.getConversation('silent')).toBeDefined();
		failing = false;
		expect(await repairUnfinished(store, 2_000_000)).toBe(1);
		expect(await store.getConversation('silent')).toBeUndefined();
		expect((await store.getUsageTotals()).voice).toMatchObject([{ activeSeconds: 15 }]);
	});

	it('marks tool calls left running as failed', async () => {
		const store = createMemoryStore();
		await store.saveConversation({ id: 'c', projectId: 'p', startedAt: 100 });
		await store.saveFragment({
			conversationId: 'c',
			seq: 0,
			speaker: 'user',
			startMs: 0,
			endMs: 900,
			text: 'hi'
		});
		await store.saveToolCall({
			conversationId: 'c',
			callId: 'k',
			name: 'save_memory',
			kind: 'function',
			args: {},
			status: 'running',
			label: 'Saving…',
			startMs: 500
		});
		await repairUnfinished(store, 1_000_000);
		expect(await store.listToolCalls('c')).toMatchObject([{ status: 'error', endMs: 900 }]);
	});

	it('leaves conversations that are live in another tab alone', async () => {
		const store = createMemoryStore();
		await store.saveConversation({ id: 'other-tab', projectId: 'p', startedAt: 100 });
		expect(await repairUnfinished(store, 1_000_000, (id) => id === 'other-tab')).toBe(0);
		expect(await store.getConversation('other-tab')).toMatchObject({ startedAt: 100 });
	});
});

describe('adoptOrphans', () => {
	it('moves conversations of a deleted project into the first project', async () => {
		const store = createMemoryStore();
		const [first] = await store.listProjects();
		await store.saveConversation({ id: 'lost', projectId: 'gone', startedAt: 1, endedAt: 2 });
		await store.saveConversation({ id: 'ok', projectId: first.id, startedAt: 3, endedAt: 4 });
		expect(await adoptOrphans(store)).toBe(1);
		expect((await store.getConversation('lost'))?.projectId).toBe(first.id);
		await store.deleteProject(first.id);
		expect(await store.listConversations()).toEqual([]);
	});
});

describe('ConversationRecorder: mute', () => {
	it('mutes and unmutes the mic while live and reports it in snapshots', async () => {
		const t = await live();
		t.recorder.setMuted(true);
		expect(t.last().muted).toBe(true);
		expect(t.env.track.enabled).toBe(false);
		t.recorder.setMuted(false);
		expect(t.last().muted).toBe(false);
		expect(t.env.track.enabled).toBe(true);
	});

	it('applies a mute pressed before the session existed', async () => {
		const t = setup();
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		const getMemory = t.store.getMemory.bind(t.store);
		t.store.getMemory = async (scope) => {
			await gate;
			return getMemory(scope);
		};
		const starting = t.recorder.start(settings, project);
		await Promise.resolve();
		expect(t.last().status).toBe('connecting');
		t.recorder.setMuted(true);
		expect(t.last().muted).toBe(true);
		release();
		await starting;
		expect(t.env.track.enabled).toBe(false);
	});

	it('ignores mute when not connecting or live', async () => {
		const t = setup();
		t.recorder.setMuted(true);
		expect(t.snapshots).toEqual([]);
		const l = await live();
		const stopping = l.recorder.stop();
		expect(l.last().status).toBe('closing');
		const closingCount = l.snapshots.length;
		l.recorder.setMuted(true);
		expect(l.snapshots).toHaveLength(closingCount);
		expect(l.env.track.enabled).toBe(true);
		l.dc().receive({ type: 'session.closed' });
		await stopping;
		expect(l.last().status).toBe('ended');
		const count = l.snapshots.length;
		l.recorder.setMuted(true);
		expect(l.snapshots).toHaveLength(count);
	});
});

describe('ConversationRecorder: typed text and images (#117)', () => {
	const image = {
		name: 'shot.png',
		thumb: 'data:image/jpeg;base64,VA==',
		dataUrl: 'data:image/jpeg;base64,QUJD'
	};

	it('sends text and images to the model and shows them in the work panel', async () => {
		const t = await live();
		t.dc().receive({ type: 'session.output_transcript.delta', delta: 'Go on.' });
		t.tick(500);
		expect(t.recorder.sendUserInput({ text: 'Error: ENOENT /tmp/x', images: [image] })).toEqual({
			ok: true
		});
		expect(t.dc().sentTypes()).toEqual(['response.item.create', 'response.create']);
		const item = t.dc().sent[0].item as { role: string; content: { type: string }[] };
		expect(item.role).toBe('user');
		expect(item.content.map((c) => c.type)).toEqual(['input_text', 'input_image']);
		expect(t.last().toolCalls).toMatchObject([
			{
				name: 'user.input',
				status: 'done',
				label: 'You sent text and 1 image',
				startMs: 500,
				// Only the preview is kept, never the full image.
				args: { text: 'Error: ENOENT /tmp/x', images: [{ name: 'shot.png', thumb: image.thumb }] }
			}
		]);
		expect(JSON.stringify(t.last().toolCalls)).not.toContain(image.dataUrl);
		// It reaches the store too, so a saved conversation shows it.
		const stopping = t.recorder.stop();
		t.dc().receive({ type: 'session.closed' });
		await stopping;
		const saved = await t.store.listToolCalls(t.last().conversation!.id);
		expect(saved.map((c) => c.name)).toEqual(['user.input']);
	});

	it('sends files to the model, and keeps only their names and sizes (#133)', async () => {
		const t = await live();
		const files = [
			{
				name: 'spec.pdf',
				size: 4,
				kind: 'pdf' as const,
				payload: { kind: 'pdf' as const, dataUrl: 'data:application/pdf;base64,JVBERg==' }
			},
			{
				name: 'log.txt',
				size: 22,
				kind: 'text' as const,
				payload: { kind: 'text' as const, text: 'secret file contents' }
			}
		];
		expect(t.recorder.sendUserInput({ text: '', images: [], files })).toEqual({ ok: true });
		const item = t.dc().sent[0].item as { content: { type: string }[] };
		expect(item.content.map((c) => c.type)).toEqual(['input_text', 'input_file', 'input_text']);
		expect(t.last().toolCalls).toMatchObject([
			{
				name: 'user.input',
				label: 'You sent 2 files',
				args: {
					text: '',
					images: [],
					files: [
						{ name: 'spec.pdf', size: 4, kind: 'pdf' },
						{ name: 'log.txt', size: 22, kind: 'text' }
					]
				}
			}
		]);
		const stored = JSON.stringify(t.last().toolCalls);
		expect(stored).not.toContain('JVBERg');
		expect(stored).not.toContain('secret file contents');
	});

	it('keeps a conversation where something was sent but nothing said', async () => {
		const t = await live();
		expect(t.recorder.sendUserInput({ text: 'Just the log', images: [] }).ok).toBe(true);
		const stopping = t.recorder.stop();
		t.dc().receive({ type: 'session.closed' });
		await stopping;
		const id = t.last().conversation!.id;
		// Titled from what was sent, as nothing was said.
		expect(await t.store.getConversation(id)).toMatchObject({ title: 'Just the log' });
		expect((await t.store.listToolCalls(id)).map((c) => c.name)).toEqual(['user.input']);
	});

	it('sends typed text alone, and redacts a key in what it stores but not in what it sends', async () => {
		const t = await live();
		const key = 'sk-' + 'c'.repeat(30);
		expect(t.recorder.sendUserInput({ text: `use ${key}`, images: [] }).ok).toBe(true);
		const item = t.dc().sent[0].item as { content: { text: string }[] };
		expect(item.content[0].text).toBe(`Typed by the user:\nuse ${key}`);
		expect(JSON.stringify(t.last().toolCalls)).not.toContain(key);
	});

	it('waits for a running backend response before asking for an answer', async () => {
		const t = setup();
		const waits: (() => void)[] = [];
		const recorder = new ConversationRecorder(
			{ ...t.deps, sleep: () => new Promise<void>((r) => waits.push(r)) },
			(s) => t.snapshots.push(s)
		);
		await recorder.start(settings, project);
		t.dc().open();
		t.dc().receive({ type: 'session.started' });
		const event = (type: string) => t.dc().receive({ type: 'response.event', event: { type } });
		event('response.created');
		expect(recorder.sendUserInput({ text: 'A GitHub search is running', images: [] }).ok).toBe(
			true
		);
		// The item goes in at once; the answer is asked for after the running response.
		expect(t.dc().sentTypes()).toEqual(['response.item.create']);
		event('response.completed');
		// The waits: the longest-wait timer, then the settle after the response ended.
		waits.at(-1)!();
		await new Promise((r) => setTimeout(r, 0));
		expect(t.dc().sentTypes()).toEqual(['response.item.create', 'response.create']);
	});

	it('does not ask while a tool result is on its way; that response answers the input', async () => {
		const t = setup();
		const waits: { ms: number; resolve: () => void }[] = [];
		let finishTool!: () => void;
		const recorder = new ConversationRecorder(
			{
				...t.deps,
				sleep: (ms) => new Promise<void>((resolve) => waits.push({ ms, resolve })),
				tools: () =>
					createRegistry([
						{
							name: 'save_memory',
							spec: saveMemoryTool({ projectId: 'p1', append: () => Promise.resolve() }).spec,
							label: () => 'Working…',
							run: () => new Promise((r) => (finishTool = () => r({ ok: true })))
						}
					])
			},
			(s) => t.snapshots.push(s)
		);
		await recorder.start(settings, project);
		t.dc().open();
		t.dc().receive({ type: 'session.started' });
		const event = (type: string, extra: object = {}) =>
			t.dc().receive({ type: 'response.event', event: { type, ...extra } });
		event('response.created');
		event('response.output_item.done', {
			item: { type: 'function_call', call_id: 'c1', name: 'save_memory', arguments: '{}' }
		});
		event('response.completed');
		// The tool still runs: typed input must not start a response yet.
		expect(recorder.sendUserInput({ text: 'meanwhile', images: [] }).ok).toBe(true);
		for (const w of waits.filter((w) => w.ms === GATE_SETTLE_MS)) w.resolve();
		await new Promise((r) => setTimeout(r, 0));
		expect(t.dc().sentTypes()).toEqual(['response.item.create']);
		finishTool();
		await new Promise((r) => setTimeout(r, 0));
		expect(t.dc().sentTypes()).toEqual([
			'response.item.create',
			'response.item.create',
			'response.create'
		]);
		// The result's response starts and sees the typed input: no second request.
		event('response.created');
		event('response.completed');
		for (const w of waits.filter((w) => w.ms === GATE_SETTLE_MS)) w.resolve();
		await new Promise((r) => setTimeout(r, 0));
		expect(
			t
				.dc()
				.sentTypes()
				.filter((x) => x === 'response.create')
		).toHaveLength(1);
	});

	it('keeps the next words apart from the ones before the typed message', async () => {
		const t = await live();
		t.dc().receive({ type: 'session.output_transcript.delta', delta: 'One.' });
		t.recorder.sendUserInput({ text: 'x', images: [] });
		t.dc().receive({ type: 'session.output_transcript.delta', delta: 'Two.' });
		expect(t.last().fragments.map((f) => f.text)).toEqual(['One.', 'Two.']);
	});

	it('records nothing when the send fails', async () => {
		const t = await live();
		const huge = { ...image, dataUrl: `data:image/jpeg;base64,${'A'.repeat(300_000)}` };
		expect(t.recorder.sendUserInput({ text: 'x', images: [huge] })).toEqual({
			ok: false,
			error: 'That is too large to send. Shorten the text, or send fewer or smaller attachments.'
		});
		expect(t.recorder.sendUserInput({ text: '', images: [] })).toMatchObject({ ok: false });
		expect(t.last().toolCalls).toEqual([]);
		expect(t.dc().sent).toEqual([]);
	});

	it('refuses before the session is live and after it ended', async () => {
		const t = setup();
		expect(t.recorder.sendUserInput({ text: 'x', images: [] })).toMatchObject({ ok: false });
		const l = await live();
		const stopping = l.recorder.stop();
		expect(l.recorder.sendUserInput({ text: 'x', images: [] })).toMatchObject({ ok: false });
		l.dc().receive({ type: 'session.closed' });
		await stopping;
	});
});

describe('ConversationRecorder: end_session (#115)', () => {
	/** A conversation whose backend can call end_session; `quiet` resolves the farewell's waits. */
	async function withEndTool() {
		const t = setup();
		const waits: (() => void)[] = [];
		const recorder = new ConversationRecorder(
			{
				...t.deps,
				sleep: () => new Promise<void>((r) => waits.push(r)),
				tools: (_p, _s, context) =>
					createRegistry([endSessionTool({ end: () => context.endSession() })])
			},
			(s) => t.snapshots.push(s)
		);
		await recorder.start(settings, project);
		t.dc().open();
		t.dc().receive({ type: 'session.started' });
		const event = (type: string, extra: object = {}) =>
			t.dc().receive({ type: 'response.event', event: { type, ...extra } });
		return { ...t, recorder, waits, event };
	}

	const call = {
		item: { type: 'function_call', call_id: 'call_1', name: 'end_session', arguments: '{}' }
	};

	it('closes the session after the goodbye and keeps the conversation as after Stop', async () => {
		const t = await withEndTool();
		t.dc().receive({ type: 'session.input_transcript.delta', delta: 'Okay, close the session.' });
		t.event('response.output_item.done', call);
		await new Promise((r) => setTimeout(r, 0));
		// The result goes back so the backend can say goodbye; the session stays open meanwhile.
		expect(t.dc().sentTypes()).toEqual(['response.item.create', 'response.create']);
		expect(t.last().status).toBe('live');
		t.event('response.created');
		t.dc().receive({ type: 'session.output_transcript.delta', delta: 'Bye!' });
		t.event('response.completed', { response: { id: 'r1' } });
		expect(t.dc().sentTypes()).not.toContain('session.close');

		// The quiet timer is the last one started.
		t.waits.at(-1)!();
		await new Promise((r) => setTimeout(r, 0));
		expect(t.dc().sentTypes().at(-1)).toBe('session.close');
		expect(t.last().status).toBe('closing');
		t.dc().receive({ type: 'session.closed' });
		await new Promise((r) => setTimeout(r, 0));
		expect(t.last().status).toBe('ended');
		expect(t.last().conversation).toMatchObject({ endReason: 'stopped' });
		expect(t.last().conversation?.endedAt).toBeDefined();
		expect(t.last().fragments.map((f) => f.text)).toEqual(['Okay, close the session.', 'Bye!']);
		expect(t.last().toolCalls).toMatchObject([
			{ name: 'end_session', status: 'done', label: 'Ending the session' }
		]);
		expect(t.held.size).toBe(0);
	});

	it('closes even when no goodbye response ever starts', async () => {
		const t = await withEndTool();
		t.dc().receive({ type: 'session.input_transcript.delta', delta: 'Stop listening.' });
		t.event('response.output_item.done', call);
		await new Promise((r) => setTimeout(r, 0));
		// The only pending wait is the cap.
		expect(t.waits).toHaveLength(1);
		t.waits[0]();
		await new Promise((r) => setTimeout(r, 0));
		expect(t.dc().sentTypes().at(-1)).toBe('session.close');
	});

	it('does not close the session when the tool is never called', async () => {
		const t = await withEndTool();
		t.event('response.created');
		t.event('response.completed', { response: { id: 'r1' } });
		expect(t.waits).toHaveLength(0);
		expect(t.dc().sentTypes()).not.toContain('session.close');
	});

	// #122: the voice model said "ending the session" without handing it to the backend.
	// A guard, not proof of the fix: words alone never close the session, and a call that
	// comes late (when the user insists) still does. Whether the voice model now delegates on
	// the first request rests on the prompt wording (end-session.spec.ts) and isn't verified live.
	it('stays open after a spoken acknowledgement alone, and ends once the tool is called', async () => {
		const t = await withEndTool();
		t.dc().receive({ type: 'session.input_transcript.delta', delta: 'End the session.' });
		t.dc().receive({ type: 'session.output_transcript.delta', delta: 'Okay, ending the session.' });
		await new Promise((r) => setTimeout(r, 0));
		expect(t.waits).toHaveLength(0);
		expect(t.dc().sentTypes()).not.toContain('session.close');
		expect(t.last().status).toBe('live');

		// The user points it out; this time the request reaches the backend.
		t.dc().receive({ type: 'session.input_transcript.delta', delta: 'It is still open.' });
		t.event('response.output_item.done', call);
		await new Promise((r) => setTimeout(r, 0));
		t.event('response.created');
		t.dc().receive({ type: 'session.output_transcript.delta', delta: 'Bye!' });
		t.event('response.completed', { response: { id: 'r1' } });
		t.waits.at(-1)!();
		await new Promise((r) => setTimeout(r, 0));
		expect(t.dc().sentTypes().at(-1)).toBe('session.close');
	});
});
