// Client delegation through the recorder (#138): the same GitHub issue workflow as Responses mode,
// with the tool loop run by the app. The data channel and the Responses API are faked.
import { describe, expect, it, vi } from 'vitest';
import { fakeEnv } from '#lib/live/fakes.ts';
import { createSession } from '#lib/live/session.ts';
import { createMemoryStore } from '#lib/store/memory.ts';
import { DEFAULT_SETTINGS, defaultProject, type Project } from '#lib/store/index.ts';
import { draftIssuesTool } from '#lib/tools/draft-issues.ts';
import { endSessionTool } from '#lib/tools/end-session.ts';
import { githubTool } from '#lib/tools/github.ts';
import { createRegistry } from '#lib/tools/registry.ts';
import { showIssueTool } from '#lib/tools/show-issue.ts';
import { hostedTools } from '#lib/tools/hosted.ts';
import type { JsonObject } from '#lib/live/index.ts';
import { ConversationRecorder, type RecorderSnapshot } from './recorder';
import { streamedReply } from './delegation/stream-fixture';
import { delegationTimelines } from './timeline';

const settings = { ...DEFAULT_SETTINGS, openaiKey: 'test-key', githubToken: 'ghp_faketoken' };
const project: Project = {
	...defaultProject(),
	id: 'p1',
	name: 'Launch',
	repos: ['acme/beta'],
	delegationMode: 'client'
};

const text = (t: string): JsonObject => ({
	type: 'message',
	id: `msg_${t.length}`,
	role: 'assistant',
	content: [{ type: 'output_text', text: t }]
});
const response = (id: string, output: JsonObject[]): JsonObject => ({
	id,
	status: 'completed',
	model: 'reasoner-x',
	output,
	usage: { input_tokens: 50, output_tokens: 10 }
});
const issueCall = (id: string, method: string, args: JsonObject, output = ''): JsonObject => ({
	type: 'mcp_call',
	id,
	server_label: 'github',
	name: method === 'read' ? 'issue_read' : 'issue_write',
	arguments: JSON.stringify({ method, owner: 'acme', repo: 'beta', ...args }),
	output
});

async function start(replies: JsonObject[], now = { t: 10_000 }) {
	const env = fakeEnv();
	const queue = [...replies];
	const bodies: JsonObject[] = [];
	const responses = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
		bodies.push(JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as JsonObject);
		const next = queue.shift();
		return next
			? Promise.resolve(streamedReply(next))
			: Promise.reject(new Error('unexpected request'));
	});
	const snapshots: RecorderSnapshot[] = [];
	const store = createMemoryStore();
	const recorder = new ConversationRecorder(
		{
			store,
			createSession: (options) => createSession(options, env.deps),
			now: () => now.t,
			newId: () => 'conv_1',
			fetch: responses,
			// Short waits pass at once; the farewell's 20 s cap never does.
			sleep: (ms) => (ms >= 20_000 ? new Promise<void>(() => {}) : Promise.resolve()),
			tools: (p, effective, context) => {
				const github = githubTool(effective.githubToken, p.repos);
				return createRegistry(
					[
						draftIssuesTool({
							repos: p.repos,
							canCreate: github !== undefined,
							add: (repo, issues) => context.drafts.add(repo, issues)
						}),
						showIssueTool({ repos: p.repos, show: (repo, n) => context.issues.show(repo, n) }),
						endSessionTool({ end: () => context.endSession() })
					],
					hostedTools(effective, github)
				);
			}
		},
		(s) => snapshots.push(s)
	);
	await recorder.start(settings, project);
	const dc = env.pc.channels[0];
	dc.open();
	dc.receive({ type: 'session.started', session: { id: 's' } });
	const user = (delta: string, start: number, end: number) =>
		dc.receive({ type: 'session.input_transcript.delta', delta, start_ms: start, end_ms: end });
	const delegate = (id: string, offset: number) =>
		dc.receive({
			type: 'session.delegation.created',
			offset_ms: offset,
			delegation: { id, type: 'delegation', target: 'client' }
		});
	const commentary = () => dc.sent.filter((e) => e.type === 'session.commentary.append');
	return { env, dc, recorder, store, bodies, snapshots, user, delegate, commentary };
}

describe('ConversationRecorder with client delegation', () => {
	it('creates the session with a client delegation and no backend', async () => {
		const t = await start([]);
		const [request] = t.env.requests;
		const body = JSON.parse(typeof request.init?.body === 'string' ? request.init.body : '{}') as {
			session: JsonObject;
		};
		expect(body.session.delegation).toEqual({ type: 'client' });
		void t.recorder.stop();
	});

	it('lists, drafts and creates issues through the app’s loop, with cards and usage', async () => {
		const t = await start([
			// One response reads the issue (GitHub runs on OpenAI's side) and ends in a function call.
			response('r1', [
				issueCall(
					'mcp_1',
					'read',
					{ issue_number: 5 },
					'{"number":5,"title":"Crash","state":"open","body":"b","user":{"login":"a"},"labels":[],"assignees":[]}'
				),
				{
					type: 'function_call',
					call_id: 'fc_1',
					name: 'draft_issues',
					arguments: JSON.stringify({
						repo: 'acme/beta',
						issues: [{ title: 'Fix crash', body: 'It crashes.', labels: ['bug'] }]
					})
				}
			]),
			response('r2', [text('I drafted one issue.\n\nSee the card.')]),
			response('r3', [
				issueCall(
					'mcp_2',
					'create',
					{ title: 'Fix crash', body: 'It crashes.' },
					'{"number":9,"html_url":"https://github.com/acme/beta/issues/9"}'
				),
				text('Created it as issue 9.')
			])
		]);
		t.user('Read issue five and draft a fix', 0, 1800);
		t.delegate('item_1', 2000);
		await vi.waitFor(() => expect(t.commentary()).toHaveLength(1));
		expect(t.commentary()[0]).toMatchObject({
			delegation_id: 'item_1',
			content: 'I drafted one issue. The full answer is on screen.'
		});

		// A draft card, next to the reading; the next request continues from the last answer.
		const snap = t.snapshots.at(-1)!;
		expect(snap.drafts.map((d) => [d.title, d.status])).toEqual([['Fix crash', 'draft']]);
		t.user('Yes, create it', 4000, 4800);
		t.delegate('item_2', 5000);
		await vi.waitFor(() => expect(t.commentary()).toHaveLength(2));
		expect(t.bodies[2].previous_response_id).toBe('r2');
		expect(t.commentary()[1].content).toBe('Created it as issue 9.');

		const done = t.snapshots.at(-1)!;
		expect(done.drafts.map((d) => [d.status, d.number])).toEqual([['created', 9]]);
		expect(done.toolCalls.map((c) => c.name)).toEqual([
			'session.delegation',
			'github.issue_read',
			'draft_issues',
			'reasoning.reply',
			'session.delegation',
			'github.issue_write',
			'reasoning.reply'
		]);
		void t.recorder.stop();
		await vi.waitFor(() => expect(t.dc.sentTypes()).toContain('session.close'));
		t.dc.receive({ type: 'session.closed', usage: { seconds: 30 } });
		await vi.waitFor(() => expect(t.snapshots.at(-1)!.status).toBe('ended'));
		const saved = await t.store.getConversation('conv_1');
		// Three requests, counted like the session's own responses are.
		expect(saved?.backendUsage).toMatchObject([{ requests: 3, inputTokens: 150 }]);
		expect(saved?.endedAt).toBeDefined();
	});

	it('stores the delegation’s times, so a past conversation shows the same timeline (#157)', async () => {
		// Every look at the clock is 100 ms later, so the order of the steps is what is measured.
		let tick = 10_000;
		const now = {
			get t() {
				return (tick += 100);
			}
		};
		const t = await start([response('r1', [text('Two issues are open.')])], now);
		t.user('List the issues', 0, 900);
		t.delegate('item_1', 1000);
		await vi.waitFor(() => expect(t.commentary()).toHaveLength(1));
		t.dc.receive({ type: 'session.output_transcript.delta', delta: 'Two issues are open.' });
		void t.recorder.stop();
		await vi.waitFor(() => expect(t.dc.sentTypes()).toContain('session.close'));
		t.dc.receive({ type: 'session.closed', usage: { seconds: 5 } });
		await vi.waitFor(() => expect(t.snapshots.at(-1)!.status).toBe('ended'));

		const calls = await t.store.listToolCalls('conv_1');
		const reply = calls.find((c) => c.name === 'reasoning.reply')!;
		const timeline = delegationTimelines(calls).get(reply.callId)!;
		expect(timeline.steps.map((s) => s.label)).toEqual([
			'Your last words arrived',
			'Handed to the reasoning model',
			'Reasoning model replied',
			'Voice began the answer'
		]);
		expect(timeline.replyMs).toBeGreaterThan(0);
		expect(timeline.voiceMs).toBeGreaterThan(timeline.replyMs!);
	});

	it('ends the session after the goodbye the model speaks about end_session', async () => {
		const t = await start([
			response('r1', [
				{ type: 'function_call', call_id: 'fc_1', name: 'end_session', arguments: '{}' }
			]),
			response('r2', [text('Bye for now!')])
		]);
		t.user('That is all, goodbye', 0, 1500);
		t.delegate('item_1', 1700);
		await vi.waitFor(() => expect(t.commentary()).toHaveLength(1));
		expect(t.commentary()[0]).toMatchObject({ delegation_id: 'item_1', content: 'Bye for now!' });
		// The voice says it; once it has spoken and gone quiet the recorder closes the session.
		t.dc.receive({ type: 'session.output_transcript.delta', delta: 'Bye for now!' });
		await vi.waitFor(() => expect(t.dc.sentTypes()).toContain('session.close'));
		t.dc.receive({ type: 'session.closed', usage: { seconds: 5 } });
		await vi.waitFor(() => expect(t.snapshots.at(-1)!.status).toBe('ended'));
	});

	it('takes typed input into the same loop and keeps the transcript through a failure', async () => {
		const t = await start([]);
		t.user('Hello there', 0, 800);
		expect(t.recorder.sendUserInput({ text: 'Use repo acme/beta', images: [] })).toEqual({
			ok: true
		});
		await vi.waitFor(() => expect(t.commentary()).toHaveLength(1));
		// No reply was queued: the request failed, the user sees a line and the voice is told.
		const snap = t.snapshots.at(-1)!;
		expect(snap.toolCalls.map((c) => [c.name, c.status])).toEqual([
			['user.input', 'done'],
			['client.request', 'error']
		]);
		expect(snap.fragments.map((f) => f.text)).toEqual(['Hello there']);
		void t.recorder.stop();
	});
});
