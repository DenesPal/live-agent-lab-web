import { describe, expect, it } from 'vitest';
import type { BackendEnvelope, JsonObject } from '#lib/live/index.ts';
import type { JsonValue, ToolCall } from '#lib/store/index.ts';
import { createRegistry, ToolError, type FunctionTool } from '#lib/tools/registry.ts';
import { ToolCallTracker } from './tool-calls';

function deferred<T>() {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
	return { promise, resolve, reject };
}

const echo = (run: FunctionTool['run']): FunctionTool => ({
	name: 'echo',
	spec: { definition: { type: 'function', name: 'echo' }, voiceHint: '', backendHint: '' },
	label: () => 'Echoing…',
	run
});

function setup(tools: FunctionTool[] = []) {
	let clock = 0;
	const saved: ToolCall[] = [];
	const sent: [string, JsonValue][] = [];
	let sendOk = true;
	const tracker = new ToolCallTracker({
		conversationId: 'c1',
		registry: createRegistry(tools),
		sinceStart: () => clock,
		sendResult: (id, out) => (sent.push([id, out]), sendOk),
		save: (call) => (saved.push(call), Promise.resolve()),
		onChange: () => {}
	});
	return {
		tracker,
		saved,
		sent,
		tick: (ms: number) => (clock += ms),
		failSends: () => (sendOk = false)
	};
}

const done = (item: JsonObject): BackendEnvelope => ({
	eventType: 'response.output_item.done',
	event: { type: 'response.output_item.done', item },
	item
});
const added = (item: JsonObject): BackendEnvelope => ({
	eventType: 'response.output_item.added',
	event: { type: 'response.output_item.added', item },
	item
});
const fnCall = (callId: string, name: string, args: string): JsonObject => ({
	type: 'function_call',
	call_id: callId,
	name,
	arguments: args
});

describe('ToolCallTracker', () => {
	it('runs a function tool, sends the result and records the call', async () => {
		const t = setup([echo((args) => Promise.resolve({ echoed: args }))]);
		t.tick(1500);
		t.tracker.handle(done(fnCall('call_1', 'echo', '{"x":1}')));
		expect(t.tracker.list()).toMatchObject([
			{ status: 'running', label: 'Echoing…', startMs: 1500 }
		]);
		await t.tracker.settled();
		expect(t.sent).toEqual([['call_1', { echoed: { x: 1 } }]]);
		expect(t.tracker.list()).toMatchObject([
			{ callId: 'call_1', status: 'done', label: 'Echoing', result: { echoed: { x: 1 } } }
		]);
		expect(t.saved.map((c) => c.status)).toEqual(['running', 'done']);
	});

	it('runs a call delivered twice only once', async () => {
		let runs = 0;
		const t = setup([echo(() => Promise.resolve(++runs))]);
		t.tracker.handle(done(fnCall('call_1', 'echo', '{}')));
		t.tracker.handle(done(fnCall('call_1', 'echo', '{}')));
		await t.tracker.settled();
		expect(runs).toBe(1);
		expect(t.sent).toHaveLength(1);
	});

	it('reports unknown tools, bad JSON and tool errors back to the model', async () => {
		const t = setup([echo(() => Promise.reject(new ToolError('Nothing to save: text is empty.')))]);
		t.tracker.handle(done(fnCall('a', 'nope', '{}')));
		t.tracker.handle(done(fnCall('b', 'echo', '{not json')));
		t.tracker.handle(done(fnCall('c', 'echo', '{}')));
		await t.tracker.settled();
		expect(t.sent).toEqual([
			['a', { error: 'Unknown tool: nope' }],
			['b', { error: 'The arguments were not valid JSON.' }],
			['c', { error: 'Nothing to save: text is empty.' }]
		]);
		expect(t.tracker.list().map((c) => c.status)).toEqual(['error', 'error', 'error']);
	});

	it('ignores function calls that are only added, not done', () => {
		const t = setup([echo(() => Promise.resolve(1))]);
		t.tracker.handle(added(fnCall('a', 'echo', '{}')));
		expect(t.tracker.list()).toEqual([]);
	});

	it('still records the result when the session is already gone', async () => {
		const gate = deferred<JsonValue>();
		const t = setup([echo(() => gate.promise)]);
		t.tracker.handle(done(fnCall('a', 'echo', '{}')));
		t.failSends();
		gate.resolve('late');
		await t.tracker.settled();
		expect(t.tracker.list()[0]).toMatchObject({ status: 'done', result: 'late' });
	});

	it('tracks hosted MCP calls from added to done', () => {
		const t = setup();
		const item = {
			type: 'mcp_call',
			id: 'mcp_1',
			server_label: 'github',
			name: 'list_issues',
			arguments: '{"repo":"a/b"}'
		};
		t.tracker.handle(added(item));
		expect(t.tracker.list()).toMatchObject([
			{ name: 'github.list_issues', kind: 'mcp', status: 'running', args: { repo: 'a/b' } }
		]);
		t.tick(800);
		t.tracker.handle(done({ ...item, output: '3 issues' }));
		expect(t.tracker.list()).toMatchObject([{ status: 'done', result: '3 issues', endMs: 800 }]);
		expect(t.sent).toEqual([]);
	});

	it('takes the arguments of an MCP call from its done item when it started without them', () => {
		const t = setup();
		const item = { type: 'mcp_call', id: 'mcp_1', server_label: 'github', name: 'list_issues' };
		t.tracker.handle(added({ ...item, arguments: '' }));
		expect(t.tracker.list()[0].args).toEqual({});
		t.tracker.handle(done({ ...item, arguments: '{"repo":"a/b"}', output: '[]' }));
		expect(t.tracker.list()[0]).toMatchObject({ status: 'done', args: { repo: 'a/b' } });

		// A done item without arguments keeps what the call started with.
		t.tracker.handle(added({ ...item, id: 'mcp_2', arguments: '{"x":1}' }));
		t.tracker.handle(done({ ...item, id: 'mcp_2', output: '[]' }));
		expect(t.tracker.list()[1]).toMatchObject({ status: 'done', args: { x: 1 } });
	});

	it('records MCP errors and ends calls still running at session end', () => {
		const t = setup();
		t.tracker.handle(
			done({
				type: 'mcp_call',
				id: 'm1',
				server_label: 'github',
				name: 'x',
				error: { message: 'Not Found' }
			})
		);
		t.tracker.handle(added({ type: 'mcp_call', id: 'm2', server_label: 'github', name: 'y' }));
		t.tracker.endRunning('The session ended before the call finished.');
		expect(t.tracker.list().map((c) => [c.status, c.error])).toEqual([
			['error', 'Not Found'],
			['error', 'The session ended before the call finished.']
		]);
	});

	it('never mutates a call a snapshot already holds', async () => {
		const t = setup([echo(() => Promise.resolve(1))]);
		t.tracker.handle(done(fnCall('a', 'echo', '{}')));
		const before = t.tracker.list()[0];
		await t.tracker.settled();
		expect(before.status).toBe('running');
	});
});

describe('ToolCallTracker answers', () => {
	it('sends exactly one answer even if the done label throws', async () => {
		const t = setup([
			{
				...echo(() => Promise.resolve('ok')),
				doneLabel: () => {
					throw new Error('label bug');
				}
			}
		]);
		t.tracker.handle(done(fnCall('a', 'echo', '{}')));
		await t.tracker.settled();
		expect(t.sent).toEqual([['a', 'ok']]);
		expect(t.tracker.list()[0]).toMatchObject({ status: 'done', label: 'Echoing' });
	});

	it('tracks built-in web searches from added to done, filling in the query on done', () => {
		const t = setup();
		t.tracker.handle(added({ type: 'web_search_call', id: 'ws_1', status: 'in_progress' }));
		expect(t.tracker.list()[0]).toMatchObject({
			callId: 'ws_1',
			name: 'web_search',
			kind: 'builtin',
			status: 'running',
			label: 'Searching the web…'
		});
		t.tick(900);
		const item = {
			type: 'web_search_call',
			id: 'ws_1',
			status: 'completed',
			action: {
				type: 'search',
				query: 'svelte runes',
				sources: [{ type: 'url', url: 'https://svelte.dev/' }]
			}
		};
		t.tracker.handle(done(item));
		t.tracker.handle(done(item)); // delivered twice: no change
		expect(t.tracker.list()).toHaveLength(1);
		expect(t.tracker.list()[0]).toMatchObject({
			status: 'done',
			label: 'Searched the web for “svelte runes”',
			args: { type: 'search', query: 'svelte runes' },
			result: { sources: [{ url: 'https://svelte.dev/' }] },
			endMs: 900
		});
		expect(t.sent).toEqual([]); // OpenAI runs it: nothing goes back
	});

	it('keeps the action from added when done arrives without one', () => {
		const t = setup();
		t.tracker.handle(
			added({ type: 'web_search_call', id: 'ws_1', action: { type: 'search', query: 'x' } })
		);
		expect(t.tracker.list()[0]?.label).toBe('Searching the web for “x”…');
		t.tracker.handle(done({ type: 'web_search_call', id: 'ws_1', status: 'completed' }));
		expect(t.tracker.list()[0]).toMatchObject({
			status: 'done',
			label: 'Searched the web for “x”',
			args: { type: 'search', query: 'x' }
		});
	});

	it('keeps known action fields when done has only some of them', () => {
		const t = setup();
		t.tracker.handle(
			added({
				type: 'web_search_call',
				id: 'ws_1',
				action: { type: 'open_page', url: 'https://example.com/page' }
			})
		);
		t.tracker.handle(
			done({
				type: 'web_search_call',
				id: 'ws_1',
				status: 'completed',
				action: { type: 'open_page', url: null }
			})
		);
		expect(t.tracker.list()[0]).toMatchObject({
			label: 'Read example.com',
			args: { type: 'open_page', url: 'https://example.com/page' }
		});
		// A different action type replaces the earlier one.
		t.tracker.handle(
			added({ type: 'web_search_call', id: 'ws_2', action: { type: 'search', query: 'a' } })
		);
		t.tracker.handle(
			done({
				type: 'web_search_call',
				id: 'ws_2',
				status: 'completed',
				action: { type: 'open_page', url: 'https://b.dev/' }
			})
		);
		expect(t.tracker.list()[1]?.args).toEqual({ type: 'open_page', url: 'https://b.dev/' });
	});

	it('records an incomplete web search as an error', () => {
		const t = setup();
		t.tracker.handle(
			done({
				type: 'web_search_call',
				id: 'ws_1',
				status: 'incomplete',
				action: { type: 'search', query: 'x' }
			})
		);
		expect(t.tracker.list()[0]).toMatchObject({
			status: 'error',
			error: 'The web search failed.'
		});
	});

	it('adds a Sources line for an answer that cites web pages, once', () => {
		const t = setup();
		const message: JsonObject = {
			type: 'message',
			id: 'msg_1',
			content: [
				{
					type: 'output_text',
					text: 'SvelteKit 3 is out.',
					annotations: [
						{ type: 'url_citation', url: 'https://svelte.dev/blog', title: 'Svelte blog' },
						{ type: 'url_citation', url: 'javascript:alert(1)', title: 'bad' },
						{ type: 'file_citation', file_id: 'f' }
					]
				}
			]
		};
		expect(ToolCallTracker.startsCall(done(message))).toBe(true);
		t.tracker.handle(done(message));
		t.tracker.handle(done(message));
		expect(t.tracker.list()).toHaveLength(2);
		expect(t.tracker.list()[1]).toMatchObject({
			callId: 'msg_1.sources',
			name: 'web_search.sources',
			kind: 'builtin',
			status: 'done',
			label: 'Sources',
			result: { sources: [{ url: 'https://svelte.dev/blog', title: 'Svelte blog' }] }
		});
		// No citations: no sources line (the answer itself is still recorded).
		const plain = { type: 'message', id: 'msg_2', content: [{ type: 'output_text', text: 'Hi' }] };
		expect(ToolCallTracker.startsCall(done(plain))).toBe(false);
		t.tracker.handle(done(plain));
		expect(t.tracker.list().map((c) => c.callId)).toEqual([
			'msg_1.reply',
			'msg_1.sources',
			'msg_2.reply'
		]);
		expect(t.sent).toEqual([]);
	});

	it('records the reasoning model’s answer once, with the text it spoke', () => {
		const t = setup();
		t.tick(500);
		const message: JsonObject = {
			type: 'message',
			id: 'msg_9',
			role: 'assistant',
			content: [
				{ type: 'output_text', text: 'Issue 3 is open.' },
				{ type: 'refusal', refusal: 'no' },
				{ type: 'output_text', text: 'Key sk-abcdefgh12345678.' }
			]
		};
		t.tracker.handle(done(message));
		t.tracker.handle(done(message));
		expect(t.tracker.list()).toHaveLength(1);
		expect(t.tracker.list()[0]).toMatchObject({
			callId: 'msg_9.reply',
			name: 'reasoning.reply',
			kind: 'builtin',
			status: 'done',
			startMs: 500,
			result: { text: 'Issue 3 is open.\nKey sk-…5678.' }
		});
		// Not a reply: another role, no text, no id, or not finished.
		t.tracker.handle(
			done({
				type: 'message',
				id: 'u',
				role: 'user',
				content: [{ type: 'output_text', text: 'x' }]
			})
		);
		t.tracker.handle(done({ type: 'message', id: 'e', content: [] }));
		t.tracker.handle(done({ type: 'message', content: [{ type: 'output_text', text: 'x' }] }));
		t.tracker.handle(
			added({ type: 'message', id: 'p', content: [{ type: 'output_text', text: 'x' }] })
		);
		expect(t.tracker.list()).toHaveLength(1);
		expect(ToolCallTracker.startsCall(done(message))).toBe(false);
	});

	it('records failed web searches and ends running ones at session end', () => {
		const t = setup();
		t.tracker.handle(
			done({
				type: 'web_search_call',
				id: 'ws_1',
				status: 'failed',
				action: { type: 'open_page', url: 'https://x.dev/a' }
			})
		);
		expect(t.tracker.list()[0]).toMatchObject({
			status: 'error',
			label: 'Reading x.dev…',
			error: "Couldn't open the page."
		});
		t.tracker.handle(added({ type: 'web_search_call', id: 'ws_2' }));
		t.tracker.handle(added({ type: 'web_search_call' })); // no id: ignored
		t.tracker.endRunning('ended');
		expect(t.tracker.list()).toHaveLength(2);
		expect(t.tracker.list()[1]).toMatchObject({ status: 'error', error: 'ended' });
	});

	it('starts an activity line only for added MCP calls and done function calls', () => {
		const fn = fnCall('a', 'echo', '{}');
		const mcp = { type: 'mcp_call', id: 'm' };
		expect(ToolCallTracker.startsCall(done(fn))).toBe(true);
		expect(ToolCallTracker.startsCall(added(fn))).toBe(false);
		expect(ToolCallTracker.startsCall(added(mcp))).toBe(true);
		expect(ToolCallTracker.startsCall(done(mcp))).toBe(false);
		const search = { type: 'web_search_call', id: 'ws' };
		expect(ToolCallTracker.startsCall(added(search))).toBe(true);
		expect(ToolCallTracker.startsCall(done(search))).toBe(false);
	});
});

describe('MCP tool lists', () => {
	it('logs the offered names and stays quiet when there are some', () => {
		const t = setup();
		t.tracker.handle(
			done({
				type: 'mcp_list_tools',
				id: 'l1',
				server_label: 'github',
				tools: [{ name: 'list_issues' }]
			})
		);
		expect(t.tracker.list()).toEqual([]);
	});

	it('shows an error line for a failed or empty list', () => {
		const t = setup();
		t.tracker.handle(
			done({
				type: 'mcp_list_tools',
				id: 'l1',
				server_label: 'github',
				error: { message: 'Bad credentials' }
			})
		);
		t.tracker.handle(done({ type: 'mcp_list_tools', id: 'l2', server_label: 'github', tools: [] }));
		t.tracker.handle(done({ type: 'mcp_list_tools', id: 'l3', server_label: 'other', tools: [] }));
		// Once per server, however often the tools are listed.
		expect(t.tracker.list().map((c) => [c.name, c.status, c.error])).toEqual([
			['github.list_tools', 'error', 'Bad credentials'],
			[
				'other.list_tools',
				'error',
				"No other tools available (the allowed tool names may not match the server's)."
			]
		]);
		expect(ToolCallTracker.startsCall(done({ type: 'mcp_list_tools', id: 'x', tools: [] }))).toBe(
			true
		);
		expect(
			ToolCallTracker.startsCall(done({ type: 'mcp_list_tools', id: 'x', tools: [{ name: 'a' }] }))
		).toBe(false);
	});
});

describe('delegation marks (#157)', () => {
	const message = (id: string, text: string): JsonObject => ({
		type: 'message',
		id,
		role: 'assistant',
		content: [{ type: 'output_text', text }]
	});
	const mark = (t: ReturnType<typeof setup>) =>
		t.tracker.list().find((c) => c.name === 'session.delegation')!;

	it('marks the moment a delegation arrived, once, with the newest words of the user', async () => {
		const t = setup();
		t.tick(1_000);
		t.tracker.heard('user');
		t.tick(1_500);
		t.tracker.recordDelegation('item_1', { target: 'responses', offsetMs: 2_000 });
		t.tick(500);
		t.tracker.recordDelegation('item_1', {});
		expect(t.tracker.list()).toHaveLength(1);
		expect(mark(t)).toMatchObject({
			callId: 'delegation-item_1',
			kind: 'builtin',
			status: 'done',
			startMs: 2_500,
			endMs: 2_500,
			args: { id: 'item_1', target: 'responses', offsetMs: 2_000, speechEndMs: 1_000 }
		});
		await t.tracker.settled();
		expect(t.saved.at(-1)?.name).toBe('session.delegation');
	});

	it('takes the user’s words once: a delegation they didn’t speak for has none', () => {
		const t = setup();
		t.tracker.heard('user');
		t.tick(100);
		t.tracker.recordDelegation('d1');
		t.tick(5_000);
		t.tracker.recordDelegation('d2');
		const [d1, d2] = t.tracker.list();
		expect(d1.args).toHaveProperty('speechEndMs', 0);
		expect(d2.args).not.toHaveProperty('speechEndMs');
	});

	it('stamps the voice’s first words, and its first words after the final reply', () => {
		const t = setup();
		t.tracker.recordDelegation('d1');
		t.tick(900);
		t.tracker.heard('assistant');
		t.tick(100);
		// Further words change nothing until a reply arrives.
		t.tracker.heard('assistant');
		expect(mark(t).args).toEqual({ id: 'd1', voiceMs: 900 });
		t.tick(4_000);
		t.tracker.handle(done(message('m1', 'The answer.')));
		t.tick(600);
		t.tracker.heard('assistant');
		t.tick(100);
		t.tracker.heard('assistant');
		expect(mark(t).args).toEqual({ id: 'd1', voiceMs: 900, answerMs: 5_600 });
	});

	it('waits for the words after the newest reply when a delegation has several', () => {
		const t = setup();
		t.tracker.recordDelegation('d1');
		t.tracker.handle(done(message('m1', 'First.')));
		t.tick(200);
		t.tracker.heard('assistant');
		expect(mark(t).args).toMatchObject({ voiceMs: 200, answerMs: 200 });
		t.tick(1_000);
		t.tracker.handle(done(message('m2', 'Second.')));
		t.tick(300);
		t.tracker.heard('assistant');
		expect(mark(t).args).toMatchObject({ voiceMs: 200, answerMs: 1_500 });
	});

	it('stamps the delegation a reply names, also after a message was typed meanwhile', () => {
		const t = setup();
		t.tracker.recordDelegation('d1');
		t.tracker.recordUserInput('Use repo acme/beta', []);
		t.tick(300);
		t.tracker.handle({ ...done(message('m1', 'Ok.')), delegationId: 'd1' });
		t.tick(200);
		t.tracker.heard('assistant');
		expect(mark(t).args).toEqual({ id: 'd1', voiceMs: 500, answerMs: 500 });
		expect(t.tracker.list().find((c) => c.callId === 'm1.reply')?.delegationId).toBe('d1');
	});

	it('gives calls that name no delegation to the newest one, until something is typed', () => {
		const t = setup();
		t.tracker.recordDelegation('d1');
		t.tracker.handle(added({ type: 'web_search_call', id: 'ws1', status: 'in_progress' }));
		t.tracker.recordUserInput('Use repo acme/beta', []);
		t.tracker.handle(added({ type: 'web_search_call', id: 'ws2', status: 'in_progress' }));
		// An event that names a delegation or none says so itself.
		t.tracker.handle({
			...added({ type: 'web_search_call', id: 'ws3', status: 'in_progress' }),
			delegationId: 'd1'
		});
		t.tracker.handle({
			...added({ type: 'web_search_call', id: 'ws4', status: 'in_progress' }),
			delegationId: null
		});
		const owner = (id: string) => t.tracker.list().find((c) => c.callId === id)?.delegationId;
		expect([owner('ws1'), owner('ws2'), owner('ws3'), owner('ws4')]).toEqual([
			'd1',
			undefined,
			'd1',
			undefined
		]);
		// The mark and the typed message belong to no delegation.
		expect(owner('user-input-1')).toBeUndefined();
		expect(mark(t)).not.toHaveProperty('delegationId');
	});

	it('does not take the user’s words for the speech of a delegation the voice already answered', () => {
		const t = setup();
		t.tracker.heard('user');
		t.tick(100);
		t.tracker.heard('assistant');
		t.tick(5_000);
		t.tracker.recordDelegation('d1');
		expect(mark(t).args).not.toHaveProperty('speechEndMs');
	});

	it('moves a delegation’s speech end when the transcript of its words arrives after it', () => {
		const t = setup();
		t.tick(1_000);
		t.tracker.heard('user', 500);
		t.tick(200);
		t.tracker.recordDelegation('d1', { offsetMs: 1_500 });
		t.tick(300);
		// Words that started before the handover point are that delegation's speech.
		t.tracker.heard('user', 1_200);
		expect(mark(t).args).toMatchObject({ speechEndMs: 1_500 });
		// Words that start after it are the next turn's: they wait for the next delegation.
		t.tick(100);
		t.tracker.heard('user', 4_000);
		expect(mark(t).args).toMatchObject({ speechEndMs: 1_500 });
		t.tick(100);
		t.tracker.recordDelegation('d2', { offsetMs: 5_000 });
		const [, d2] = t.tracker.list();
		expect(d2.args).toHaveProperty('speechEndMs', 1_600);
	});
});
