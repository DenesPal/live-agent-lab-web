import { describe, expect, it, vi } from 'vitest';
import type { JsonObject, JsonValue, LiveSession } from '#lib/live/index.ts';
import { DEFAULT_SETTINGS, type Settings } from '#lib/store/index.ts';
import { createRegistry, ToolError, type FunctionTool } from '#lib/tools/registry.ts';
import { ClientDelegation, MAX_ROUNDS } from './client-delegation';
import type { DelegationDeps } from './mode';
import { replyEvents, sseResponse, streamedReply } from './stream-fixture';

const settings: Settings = {
	...DEFAULT_SETTINGS,
	openaiKey: 'test-key',
	reasoningModel: 'reasoner-x',
	delegationMode: 'client'
};

const runMemory = vi.fn(() => Promise.resolve<JsonValue>({ saved: true }));
const memoryTool: FunctionTool = {
	name: 'save_memory',
	spec: {
		definition: { type: 'function', name: 'save_memory', parameters: { type: 'object' } },
		voiceHint: 'v',
		backendHint: 'b'
	},
	label: () => 'Saving…',
	run: runMemory
};
const failingTool: FunctionTool = {
	...memoryTool,
	name: 'broken',
	run: () => Promise.reject(new ToolError('No can do'))
};

/** The JSON body a request was made with. */
const bodyOf = (init?: RequestInit): JsonObject =>
	JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as JsonObject;

const message = (text: string, id = 'msg_1'): JsonObject => ({
	type: 'message',
	id,
	role: 'assistant',
	content: [{ type: 'output_text', text }]
});
const call = (name: string, id: string, args = '{}'): JsonObject => ({
	type: 'function_call',
	call_id: id,
	name,
	arguments: args
});
const reply = (id: string, output: JsonObject[], extra: JsonObject = {}): JsonObject => ({
	id,
	status: 'completed',
	model: 'reasoner-x',
	output,
	usage: { input_tokens: 100, output_tokens: 20 },
	...extra
});

type Sent = JsonObject;

function setup(
	replies: (JsonObject | Response | Error)[],
	options: { live?: boolean; settings?: Settings; tools?: FunctionTool[] } = {}
) {
	const sent: Sent[] = [];
	const bodies: JsonObject[] = [];
	const queue = [...replies];
	const fetchMock = vi.fn((url: RequestInfo | URL, init?: RequestInit) => {
		const body = bodyOf(init);
		bodies.push(body);
		const next = queue.shift();
		if (next === undefined) return Promise.reject(new Error('unexpected request'));
		if (next instanceof Error) return Promise.reject(next);
		return Promise.resolve(next instanceof Response ? next : streamedReply(next));
	});
	const live = options.live ?? true;
	const session = {
		send: (event: JsonObject) => {
			sent.push(event);
			return true;
		}
	} as unknown as LiveSession;
	const resultSent = vi.fn();
	const onUsage = vi.fn();
	const warnings: string[] = [];
	const deps: DelegationDeps = {
		conversationId: 'c1',
		registry: createRegistry(options.tools ?? [memoryTool, failingTool]),
		settings: options.settings ?? settings,
		reasoningModel: 'reasoner-x',
		fetch: fetchMock,
		deliver: (envelope) => mode.handleBackendEvent(envelope),
		sinceStart: () => 0,
		liveSession: () => (live ? session : undefined),
		resultSent,
		saveToolCall: async () => {},
		onChange: () => {},
		onUsage,
		warn: (m) => warnings.push(m),
		sleep: () => Promise.resolve()
	};
	const mode: ClientDelegation = new ClientDelegation(deps);
	mode.sessionConfig({
		settings: options.settings ?? settings,
		project: {
			id: 'p',
			name: 'P',
			repos: [],
			instructions: 'Be kind.',
			createdAt: 0
		},
		globalMemory: '',
		projectMemory: '',
		tools: (options.tools ?? [memoryTool, failingTool]).map((t) => t.spec)
	});
	/** Lets the run finish: it is async and chained. */
	const idle = async () => {
		for (let i = 0; i < 50; i++) await Promise.resolve();
		await vi.waitFor(() => expect(running()).toBe(false));
	};
	const running = () => (mode as unknown as { running: unknown }).running !== undefined;
	const say = (speaker: 'user' | 'assistant', text: string, startMs: number, endMs: number) =>
		mode.handleSessionEvent({ type: 'transcriptDelta', speaker, text, startMs, endMs });
	const delegate = (id: string, offsetMs = 1000) =>
		mode.handleSessionEvent({ type: 'delegation', id, offsetMs, target: 'client' });
	/** The activity lines, without the delegation marks (#157), which have their own tests. */
	const calls = () => mode.toolCalls().filter((c) => c.name !== 'session.delegation');
	return {
		mode,
		sent,
		bodies,
		fetchMock,
		resultSent,
		onUsage,
		warnings,
		idle,
		say,
		delegate,
		calls
	};
}

const speech = (sent: Sent[]) => sent.filter((e) => e.type === 'session.commentary.append');

describe('ClientDelegation: the tool loop', () => {
	it('answers a delegation from the transcript: one request, then a spoken lead for its id', async () => {
		const t = setup([
			reply('r1', [message('I found three open issues.\n\n- #1 Crash\n- #2 Typo\n- #3 Slow')])
		]);
		t.say('user', 'List the open issues', 0, 900);
		t.delegate('item_1', 1000);
		await t.idle();

		expect(t.bodies).toHaveLength(1);
		const body = t.bodies[0];
		expect(body).toMatchObject({
			model: 'reasoner-x',
			store: true,
			tool_choice: 'auto',
			parallel_tool_calls: false
		});
		expect(body.previous_response_id).toBeUndefined();
		expect(body.service_tier).toBeUndefined();
		expect(JSON.stringify(body.instructions)).toContain('How requests reach you');
		expect(JSON.stringify(body.input)).toContain('User: List the open issues');
		// The full answer is in the work panel; the voice gets the lead and a pointer to the screen.
		expect(t.calls().map((c) => c.name)).toEqual(['reasoning.reply']);
		expect(speech(t.sent)).toEqual([
			{
				type: 'session.commentary.append',
				delegation_id: 'item_1',
				content: 'I found three open issues. The full answer is on screen.'
			}
		]);
		expect(t.mode.backendUsage()).toMatchObject([{ model: 'reasoner-x', inputTokens: 100 }]);
		expect(t.onUsage).toHaveBeenCalledTimes(1);
	});

	it('runs function calls here and continues until a final answer', async () => {
		const t = setup([
			reply('r1', [call('save_memory', 'call_1', '{"scope":"project","text":"x"}')]),
			reply('r2', [message('Saved it.')])
		]);
		t.say('user', 'Remember x', 0, 900);
		t.delegate('item_1');
		await t.idle();

		expect(runMemory).toHaveBeenCalledWith({ scope: 'project', text: 'x' });
		expect(t.bodies).toHaveLength(2);
		// The second request continues from the first and carries only the result.
		expect(t.bodies[1].previous_response_id).toBe('r1');
		expect(t.bodies[1].input).toEqual([
			{ type: 'function_call_output', call_id: 'call_1', output: '{"saved":true}' }
		]);
		expect(t.calls().map((c) => [c.name, c.status])).toEqual([
			['save_memory', 'done'],
			['reasoning.reply', 'done']
		]);
		expect(t.resultSent).toHaveBeenCalledTimes(1);
		expect(speech(t.sent)[0]).toMatchObject({ delegation_id: 'item_1', content: 'Saved it.' });
		// Both responses cost something.
		expect(t.mode.backendUsage()[0]).toMatchObject({ requests: 2, inputTokens: 200 });
	});

	it('hands a refused or failing tool call back to the model as an error', async () => {
		const t = setup([
			reply('r1', [
				call('nope', 'c1'),
				call('broken', 'c2'),
				call('save_memory', 'c3', 'not json')
			]),
			reply('r2', [message('Some of that failed.')])
		]);
		t.say('user', 'Do things', 0, 900);
		t.delegate('item_1');
		await t.idle();

		const outputs = t.bodies[1].input as JsonObject[];
		expect(
			outputs.map((o) => [
				o.call_id,
				JSON.parse(JSON.parse(JSON.stringify(o.output)) as string) as JsonValue
			])
		).toEqual([
			['c1', { error: 'Unknown tool: nope' }],
			['c2', { error: 'No can do' }],
			['c3', { error: 'The arguments were not valid JSON.' }]
		]);
		expect(speech(t.sent)[0].content).toBe('Some of that failed.');
	});

	it('shows hosted calls and web sources as the session events would, then the answer', async () => {
		const t = setup([
			reply('r1', [
				{
					type: 'mcp_call',
					id: 'mcp_1',
					server_label: 'github',
					name: 'list_issues',
					arguments: '{}',
					output: '[]'
				},
				{
					type: 'web_search_call',
					id: 'ws_1',
					status: 'completed',
					action: { type: 'search', query: 'q' }
				},
				message('Nothing open.')
			])
		]);
		t.say('user', 'Anything open?', 0, 900);
		t.delegate('item_1');
		await t.idle();
		expect(t.calls().map((c) => [c.name, c.kind, c.status])).toEqual([
			['github.list_issues', 'mcp', 'done'],
			['web_search', 'builtin', 'done'],
			['reasoning.reply', 'builtin', 'done']
		]);
	});

	it('continues from the last answer and sends only newer speech', async () => {
		const t = setup([
			reply('r1', [message('Here are the drafts.')]),
			reply('r2', [message('Created.')])
		]);
		t.say('user', 'Draft two issues', 0, 900);
		t.delegate('item_1', 1000);
		await t.idle();
		t.say('assistant', 'I drafted two issues for you.', 1200, 2400);
		t.say('user', 'Yes, create them', 3000, 3800);
		t.delegate('item_2', 4000);
		await t.idle();

		expect(t.bodies[1].previous_response_id).toBe('r1');
		const text = JSON.stringify(t.bodies[1].input);
		expect(text).toContain('User: Yes, create them');
		expect(text).toContain('I drafted two issues for you.');
		expect(text).not.toContain('Draft two issues');
		expect(speech(t.sent).map((e) => e.delegation_id)).toEqual(['item_1', 'item_2']);
	});

	it('resumes after a failed request without asking for the finished tool work again', async () => {
		const t = setup([
			reply('r1', [call('save_memory', 'c1', '{"scope":"project","text":"x"}')]),
			new Response(JSON.stringify({ error: { message: 'Overloaded' } }), { status: 500 }),
			reply('r3', [message('Saved, and done.')])
		]);
		runMemory.mockClear();
		t.say('user', 'Remember x', 0, 900);
		t.delegate('item_1', 1000);
		await t.idle();
		expect(JSON.stringify(speech(t.sent)[0].content)).toContain('did not work');
		t.say('user', 'Try again', 3000, 3500);
		t.delegate('item_2', 3600);
		await t.idle();

		// Continues from the response that made the call, with its result and the new speech.
		expect(t.bodies[2].previous_response_id).toBe('r1');
		const input = t.bodies[2].input as JsonObject[];
		expect(input[0]).toMatchObject({ type: 'function_call_output', call_id: 'c1' });
		expect(JSON.stringify(input)).toContain('Try again');
		expect(JSON.stringify(input)).not.toContain('Remember x');
		expect(runMemory).toHaveBeenCalledTimes(1);
		expect(speech(t.sent)[1]).toMatchObject({
			delegation_id: 'item_2',
			content: 'Saved, and done.'
		});
	});

	it('does not run the function calls of a failed response', async () => {
		const t = setup([
			reply('r1', [call('save_memory', 'c1', '{"scope":"project","text":"x"}')], {
				status: 'failed',
				error: { message: 'Overloaded' }
			})
		]);
		runMemory.mockClear();
		t.say('user', 'Remember x', 0, 900);
		t.delegate('item_1');
		await t.idle();
		expect(runMemory).not.toHaveBeenCalled();
		expect(JSON.stringify(speech(t.sent)[0].content)).toContain('Overloaded');
		expect(t.mode.backendUsage()).toHaveLength(1);
	});

	it('sends typed input of a failed run with the next one, and keeps the voice result short', async () => {
		const long = 'x'.repeat(2000);
		const t = setup([
			new Response(JSON.stringify({ error: { message: long } }), { status: 500 }),
			reply('r2', [message(`${'日本語'.repeat(500)}`)])
		]);
		t.mode.sendUserInput({ text: 'the log line', images: [] });
		await t.idle();
		const failure = JSON.stringify(speech(t.sent)[0].content);
		expect(failure.length).toBeLessThan(500);
		t.say('user', 'Try again', 0, 500);
		t.delegate('item_2', 600);
		await t.idle();
		expect(JSON.stringify(t.bodies[1].input)).toContain('the log line');
		const spoken = speech(t.sent)[1].content as string;
		expect(new TextEncoder().encode(spoken).length).toBeLessThanOrEqual(1500);
	});

	it('sends speech whose transcript trailed the window to the next request', async () => {
		const t = setup([reply('r1', [message('One.')]), reply('r2', [message('Two.')])]);
		t.say('user', 'Read issue 5', 0, 1200);
		t.say('assistant', 'On it.', 2100, 2600);
		t.delegate('item_1', 2000);
		await t.idle();
		t.say('user', ' and issue 6', 1500, 2000);
		t.delegate('item_2', 3000);
		await t.idle();
		expect(JSON.stringify(t.bodies[1].input)).toContain('and issue 6');
	});

	it('starts over from the transcript when the chained response is gone', async () => {
		const gone = new Response(
			JSON.stringify({
				error: { message: 'Previous response not found', code: 'previous_response_not_found' }
			}),
			{ status: 404 }
		);
		const t = setup([reply('r1', [message('One.')]), gone, reply('r3', [message('Two.')])]);
		t.say('user', 'First thing', 0, 900);
		t.delegate('item_1');
		await t.idle();
		t.say('user', 'Second thing', 3000, 3900);
		t.delegate('item_2', 4000);
		await t.idle();

		expect(t.bodies).toHaveLength(3);
		expect(t.bodies[1].previous_response_id).toBe('r1');
		expect(t.bodies[2].previous_response_id).toBeUndefined();
		// Everything again, since the model has no memory of the first run now.
		expect(JSON.stringify(t.bodies[2].input)).toContain('First thing');
		expect(speech(t.sent).map((e) => e.content)).toEqual(['One.', 'Two.']);
	});

	it('tells the voice, and shows an error line, when the request fails', async () => {
		const t = setup([
			new Response(
				JSON.stringify({ error: { message: 'Bad key sk-abcdefghijklmnopqrstuvwxyz123456' } }),
				{ status: 401 }
			)
		]);
		t.say('user', 'Do it', 0, 900);
		t.delegate('item_1');
		await t.idle();

		const [line] = t.calls();
		expect(line).toMatchObject({ name: 'client.request', status: 'error' });
		expect(line.error).toContain('HTTP 401');
		expect(JSON.stringify([line, t.sent])).not.toContain('abcdefghijklmnop');
		expect(speech(t.sent)[0]).toMatchObject({ delegation_id: 'item_1' });
		expect(JSON.stringify(speech(t.sent)[0].content)).toContain('did not work');
		// The next request starts clean.
		expect(t.warnings).toEqual([]);
	});

	it('stops a model that keeps calling tools', async () => {
		const t = setup(
			Array.from({ length: MAX_ROUNDS + 1 }, (_, i) =>
				reply(`r${i}`, [call('save_memory', `c${i}`, '{"scope":"project","text":"x"}')])
			)
		);
		t.say('user', 'Loop', 0, 900);
		t.delegate('item_1');
		await t.idle();
		expect(t.bodies).toHaveLength(MAX_ROUNDS);
		expect(t.calls().at(-1)).toMatchObject({ name: 'client.request', status: 'error' });
	});

	it('reports a failed response and one without an answer', async () => {
		const failed = setup([
			reply('r1', [], { status: 'failed', error: { message: 'The model is overloaded' } })
		]);
		failed.say('user', 'Do it', 0, 900);
		failed.delegate('item_1');
		await failed.idle();
		expect(JSON.stringify(speech(failed.sent)[0].content)).toContain('overloaded');
		// Its usage is still counted.
		expect(failed.mode.backendUsage()).toHaveLength(1);

		const empty = setup([reply('r1', [])]);
		empty.say('user', 'Do it', 0, 900);
		empty.delegate('item_1');
		await empty.idle();
		expect(JSON.stringify(speech(empty.sent)[0].content)).toContain('no answer text');
	});

	it('sends the settings that shape the request: tier, model and the web search include', async () => {
		const withSearch = {
			...settings,
			serviceTier: 'priority' as const
		};
		const search: FunctionTool = {
			...memoryTool,
			name: 'search_stub',
			spec: { ...memoryTool.spec, definition: { type: 'web_search' } }
		};
		const t = setup([reply('r1', [message('Ok.')])], {
			settings: withSearch,
			tools: [memoryTool, search]
		});
		t.say('user', 'Hi', 0, 100);
		t.delegate('item_1');
		await t.idle();
		expect(t.bodies[0]).toMatchObject({
			service_tier: 'priority',
			include: ['web_search_call.action.sources']
		});
		const [, init] = t.fetchMock.mock.calls[0];
		expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer test-key');
		expect(t.fetchMock.mock.calls[0][0]).toBe('https://api.openai.com/v1/responses');
	});
});

describe('ClientDelegation: requests and typed input', () => {
	it('waits for the transcript of the last words, within a bound', async () => {
		const sleeps: number[] = [];
		const t = setup([reply('r1', [message('Ok.')])]);
		const deps = (t.mode as unknown as { deps: DelegationDeps }).deps;
		deps.sleep = (ms) => {
			sleeps.push(ms);
			// The user's words arrive while the request waits.
			if (sleeps.length === 2) t.say('user', ' issues', 2000, 4900);
			return Promise.resolve();
		};
		// The event's offset is 5000 but the user's speech is only known up to 2000.
		t.say('user', 'List', 0, 2000);
		t.delegate('item_1', 5000);
		await t.idle();
		expect(sleeps.length).toBeGreaterThanOrEqual(2);
		expect(sleeps.length).toBeLessThan(10);
		expect(JSON.stringify(t.bodies[0].input)).toContain('User: List issues');
	});

	it('answers typed text and images in the same loop, for the session rather than a delegation', async () => {
		const t = setup([reply('r1', [message('That is a stack trace.')])]);
		const result = t.mode.sendUserInput({
			text: 'Why does this fail?',
			images: ['data:image/jpeg;base64,AAAA'],
			files: []
		});
		expect(result).toEqual({ ok: true });
		await t.idle();

		const input = t.bodies[0].input as JsonObject[];
		const [item] = input.filter((i) => i.role === 'user');
		expect(JSON.stringify(item)).toContain('Typed by the user:\\nWhy does this fail?');
		expect(JSON.stringify(item)).toContain('"type":"input_image"');
		expect(speech(t.sent)[0]).toMatchObject({
			delegation_id: null,
			content: 'That is a stack trace.'
		});
	});

	it('refuses typed input when the session is gone or the message is empty', () => {
		const gone = setup([], { live: false });
		expect(gone.mode.sendUserInput({ text: 'hi', images: [] })).toEqual({
			ok: false,
			reason: 'closed'
		});
		const t = setup([]);
		expect(t.mode.sendUserInput({ text: ' ', images: [] })).toEqual({
			ok: false,
			reason: 'empty'
		});
	});

	it('runs one request at a time: input typed meanwhile and a newer request wait their turn', async () => {
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		const t = setup([]);
		const replies = [reply('r1', [message('First.')]), reply('r2', [message('Second.')])];
		t.fetchMock.mockImplementation(async (_url, init) => {
			t.bodies.push(bodyOf(init));
			if (t.bodies.length === 1) await gate;
			return streamedReply(replies[t.bodies.length - 1]);
		});
		t.say('user', 'First', 0, 500);
		t.delegate('item_1', 600);
		await vi.waitFor(() => expect(t.bodies).toHaveLength(1));
		// While the first request runs: another delegation, a third, and typed text.
		t.say('user', 'Actually something else', 700, 1500);
		t.delegate('item_2', 1600);
		t.delegate('item_3', 1700);
		t.mode.sendUserInput({ text: 'detail', images: [] });
		expect(t.bodies).toHaveLength(1);
		release();
		await t.idle();

		expect(t.bodies).toHaveLength(2);
		expect(t.bodies[1].previous_response_id).toBe('r1');
		const input = JSON.stringify(t.bodies[1].input);
		expect(input).toContain('Actually something else');
		expect(input).toContain('detail');
		// The first is answered; the two that came together are answered once, for the newest.
		expect(
			t.sent.map((e) => [e.type, e.delegation_id, e.type === 'session.thinking.append'])
		).toEqual([
			['session.commentary.append', 'item_1', false],
			['session.thinking.append', 'item_2', true],
			['session.commentary.append', 'item_3', false]
		]);
	});

	it('ignores a delegation meant for Responses and one it has already seen', async () => {
		const t = setup([reply('r1', [message('Ok.')])]);
		t.say('user', 'Hi', 0, 100);
		t.mode.handleSessionEvent({ type: 'delegation', id: 'x', target: 'responses' });
		t.delegate('item_1');
		t.delegate('item_1');
		await t.idle();
		expect(t.bodies).toHaveLength(1);
	});

	it('stops when the session ends: nothing is sent, and a waiting tool is released', async () => {
		const t = setup([]);
		let release!: (v: Response) => void;
		t.fetchMock.mockImplementation(
			(_url, init) =>
				new Promise<Response>((resolve, reject) => {
					release = resolve;
					init?.signal?.addEventListener('abort', () =>
						reject(new DOMException('x', 'AbortError'))
					);
				})
		);
		t.say('user', 'Hi', 0, 100);
		t.delegate('item_1');
		await vi.waitFor(() => expect(t.fetchMock).toHaveBeenCalled());
		t.mode.sessionEnded();
		await t.idle();
		void release;
		expect(t.sent).toEqual([]);
		expect(t.calls()).toEqual([]);
		await t.mode.settle(Promise.resolve());
	});
});

/** A streamed reply the test feeds by hand: events arrive when it says. */
function openStream() {
	const encoder = new TextEncoder();
	let controller!: ReadableStreamDefaultController<Uint8Array>;
	const body = new ReadableStream<Uint8Array>({ start: (c) => (controller = c) });
	return {
		response: new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }),
		push: (...events: JsonObject[]) => {
			for (const e of events)
				controller.enqueue(
					encoder.encode(`event: ${e.type as string}\ndata: ${JSON.stringify(e)}\n\n`)
				);
		},
		close: () => controller.close(),
		fail: (e: Error) => controller.error(e)
	};
}

const search = (id: string, extra: JsonObject = {}): JsonObject => ({
	type: 'web_search_call',
	id,
	status: 'in_progress',
	action: { type: 'search', query: 'weather in Pest' },
	...extra
});
const added = (item: JsonObject): JsonObject => ({ type: 'response.output_item.added', item });
const done = (item: JsonObject): JsonObject => ({ type: 'response.output_item.done', item });
const completed = (response: JsonObject): JsonObject => ({ type: 'response.completed', response });
const lines = (t: ReturnType<typeof setup>) => t.calls().map((c) => [c.name, c.status] as const);

describe('ClientDelegation: streamed requests (#156)', () => {
	it('asks for a stream', async () => {
		const t = setup([reply('r1', [message('Hi.')])]);
		t.say('user', 'Hello', 0, 900);
		t.delegate('item_1');
		await t.idle();
		expect(t.bodies[0].stream).toBe(true);
	});

	it('shows searches and hosted calls while they run, in order, before the answer arrives', async () => {
		const t = setup([]);
		const stream = openStream();
		t.fetchMock.mockResolvedValueOnce(stream.response);
		t.say('user', 'Is it raining?', 0, 900);
		t.delegate('item_1');
		await vi.waitFor(() => expect(t.fetchMock).toHaveBeenCalled());

		stream.push(
			{ type: 'response.created', response: { id: 'r1', status: 'in_progress' } },
			added({ type: 'mcp_list_tools', id: 'mcpl_1', server_label: 'github', tools: [] }),
			added(search('ws_1', { action: {} }))
		);
		await vi.waitFor(() => expect(lines(t)).toEqual([['web_search', 'running']]));

		const found = search('ws_1', {
			status: 'completed',
			action: {
				type: 'search',
				query: 'weather in Pest',
				sources: [{ type: 'url', url: 'https://example.com/w' }]
			}
		});
		const mcp: JsonObject = {
			type: 'mcp_call',
			id: 'mcp_1',
			server_label: 'github',
			name: 'list_issues',
			arguments: '{}',
			output: '[]'
		};
		stream.push(
			{ type: 'response.web_search_call.searching', item_id: 'ws_1' }, // not an item event: ignored
			done(found),
			added({ ...mcp, output: null }),
			{ type: 'response.output_text.delta', delta: 'Not ' }
		);
		await vi.waitFor(() =>
			expect(lines(t)).toEqual([
				['web_search', 'done'],
				['github.list_issues', 'running']
			])
		);
		// Nothing is told to the voice, and the answer isn't there yet.
		expect(speech(t.sent)).toEqual([]);

		const answer = message('No rain today.\n\nA longer note.');
		const final = reply('r1', [found, mcp, answer]);
		stream.push(done(mcp), done(answer), completed(final));
		stream.close();
		await t.idle();

		expect(lines(t)).toEqual([
			['web_search', 'done'],
			['github.list_issues', 'done'],
			['reasoning.reply', 'done']
		]);
		// Delivered once each, not again with the whole response; usage counted once.
		expect(t.calls()).toHaveLength(3);
		expect(t.mode.backendUsage()).toHaveLength(1);
		expect(t.onUsage).toHaveBeenCalledTimes(1);
		expect(speech(t.sent)[0]).toMatchObject({
			delegation_id: 'item_1',
			content: expect.stringContaining('No rain today.') as unknown
		});
	});

	it('runs a function call when its response is whole, and continues from it', async () => {
		runMemory.mockClear();
		const t = setup([]);
		const stream = openStream();
		const memoryCall = call('save_memory', 'c1', '{"scope":"project","text":"x"}');
		t.fetchMock
			.mockResolvedValueOnce(stream.response)
			.mockResolvedValueOnce(streamedReply(reply('r2', [message('Saved.')])));
		t.say('user', 'Remember x', 0, 900);
		t.delegate('item_1');
		await vi.waitFor(() => expect(t.fetchMock).toHaveBeenCalled());

		stream.push(added(memoryCall), done(memoryCall));
		await new Promise((r) => setTimeout(r, 10));
		// The model may still fail: its call waits for the response to finish.
		expect(runMemory).not.toHaveBeenCalled();
		stream.push(completed(reply('r1', [memoryCall])));
		stream.close();
		await t.idle();

		expect(runMemory).toHaveBeenCalledTimes(1);
		const second = bodyOf(t.fetchMock.mock.calls[1][1]);
		expect(second.previous_response_id).toBe('r1');
		expect(second.input).toEqual([
			expect.objectContaining({ type: 'function_call_output', call_id: 'c1' })
		]);
		expect(speech(t.sent)[0]).toMatchObject({ content: 'Saved.' });
		expect(t.mode.backendUsage()[0]).toMatchObject({ requests: 2 });
	});

	it('reads events split across chunks, CRLF line ends and a [DONE] marker', async () => {
		const final = reply('r1', [search('ws_1', { status: 'completed' }), message('Done.')]);
		const events = replyEvents(final);
		const raw = events.map((e) => `data: ${JSON.stringify(e)}\r\n\r\n`);
		const t = setup([sseResponse([...raw, 'data: [DONE]\n\n'], { chunkSize: 7 })]);
		t.say('user', 'Search', 0, 900);
		t.delegate('item_1');
		await t.idle();
		expect(lines(t)).toEqual([
			['web_search', 'done'],
			['reasoning.reply', 'done']
		]);
		expect(speech(t.sent)[0]).toMatchObject({ content: 'Done.' });
	});

	it('reports an error event in the stream, and ends the call that was running', async () => {
		const t = setup([
			sseResponse([
				added(search('ws_1')),
				{
					type: 'error',
					code: 'server_error',
					message: 'The model fell over sk-abcdefghijklmnop1234'
				}
			])
		]);
		t.say('user', 'Search', 0, 900);
		t.delegate('item_1');
		await t.idle();

		expect(lines(t)).toEqual([
			['web_search', 'error'],
			['client.request', 'error']
		]);
		const spoken = JSON.stringify(speech(t.sent)[0].content);
		expect(spoken).toContain('fell over');
		expect(spoken).not.toContain('sk-abcdefghijklmnop1234');
		expect(t.warnings).toEqual([]);
	});

	it('reports a failed response event, counts its usage and runs none of its calls', async () => {
		runMemory.mockClear();
		const failed = reply('r1', [], { status: 'failed', error: { message: 'Overloaded' } });
		const t = setup([
			sseResponse([
				added(search('ws_1')),
				added(call('save_memory', 'c1')),
				done(call('save_memory', 'c1')),
				{ type: 'response.failed', response: failed }
			])
		]);
		t.say('user', 'Search', 0, 900);
		t.delegate('item_1');
		await t.idle();
		expect(runMemory).not.toHaveBeenCalled();
		expect(lines(t)).toEqual([
			['web_search', 'error'],
			['client.request', 'error']
		]);
		expect(JSON.stringify(speech(t.sent)[0].content)).toContain('Overloaded');
		expect(t.mode.backendUsage()).toHaveLength(1);
	});

	it('reports a stream that is cut off, whether it ends early or the connection drops', async () => {
		const ended = setup([sseResponse([added(search('ws_1'))])]);
		ended.say('user', 'Search', 0, 900);
		ended.delegate('item_1');
		await ended.idle();
		expect(lines(ended)).toEqual([
			['web_search', 'error'],
			['client.request', 'error']
		]);
		expect(JSON.stringify(speech(ended.sent)[0].content)).toContain('ended before');

		const dropped = setup([
			sseResponse([added(search('ws_1'))], { error: new TypeError('network error') })
		]);
		dropped.say('user', 'Search', 0, 900);
		dropped.delegate('item_1');
		await dropped.idle();
		expect(JSON.stringify(speech(dropped.sent)[0].content)).toContain('cut off');
		expect(lines(dropped)[0]).toEqual(['web_search', 'error']);
	});

	it('picks up again after a cut-off stream that had made calls', async () => {
		runMemory.mockClear();
		const memoryCall = call('save_memory', 'c1', '{"scope":"project","text":"x"}');
		const t = setup([
			reply('r1', [memoryCall]),
			sseResponse([added(search('ws_1'))]),
			reply('r3', [message('All done.')])
		]);
		t.say('user', 'Remember x', 0, 900);
		t.delegate('item_1');
		await t.idle();
		t.say('user', 'Try again', 3000, 3500);
		t.delegate('item_2', 3600);
		await t.idle();
		expect(runMemory).toHaveBeenCalledTimes(1);
		expect(t.bodies[2].previous_response_id).toBe('r1');
		expect(speech(t.sent)[1]).toMatchObject({ content: 'All done.' });
	});

	it('stops reading when the session ends mid-stream: nothing is sent', async () => {
		const t = setup([]);
		const stream = openStream();
		t.fetchMock.mockImplementationOnce((_url, init) => {
			init?.signal?.addEventListener('abort', () =>
				stream.fail(new DOMException('aborted', 'AbortError'))
			);
			return Promise.resolve(stream.response);
		});
		t.say('user', 'Search', 0, 900);
		t.delegate('item_1');
		await vi.waitFor(() => expect(t.fetchMock).toHaveBeenCalled());
		stream.push(added(search('ws_1')));
		await vi.waitFor(() => expect(lines(t)).toEqual([['web_search', 'running']]));
		t.mode.sessionEnded();
		await t.idle();
		expect(t.sent).toEqual([]);
		expect(t.warnings).toEqual([]);
		await t.mode.settle(Promise.resolve());
		expect(lines(t)).toEqual([['web_search', 'error']]);
	});

	it('reads an error event whose fields are nested, and a response that ends incomplete', async () => {
		const nested = setup([
			sseResponse([{ type: 'error', error: { code: 'rate_limit_exceeded', message: 'Slow down' } }])
		]);
		nested.say('user', 'Hi', 0, 900);
		nested.delegate('item_1');
		await nested.idle();
		expect(JSON.stringify(speech(nested.sent)[0].content)).toContain('Slow down');

		const cut = reply('r1', [message('Part of it.')], { status: 'incomplete' });
		const incomplete = setup([sseResponse([...replyEvents(cut).slice(0, -1), completed(cut)])]);
		incomplete.say('user', 'Hi', 0, 900);
		incomplete.delegate('item_1');
		await incomplete.idle();
		expect(speech(incomplete.sent)[0]).toMatchObject({ content: 'Part of it.' });
		expect(incomplete.mode.backendUsage()).toHaveLength(1);
	});

	it('takes the sources of a search from the whole response when the streamed item has none', async () => {
		const sources = [{ type: 'url', url: 'https://example.com/w' }];
		const bare = search('ws_1', { status: 'completed' });
		const full = search('ws_1', {
			status: 'completed',
			action: { type: 'search', query: 'weather in Pest', sources }
		});
		const t = setup([
			sseResponse([
				added(search('ws_1')),
				done(bare),
				completed(reply('r1', [full, message('Dry.')]))
			])
		]);
		t.say('user', 'Search', 0, 900);
		t.delegate('item_1');
		await t.idle();
		expect(t.calls()[0]).toMatchObject({
			name: 'web_search',
			status: 'done',
			result: { sources: [{ url: 'https://example.com/w' }] }
		});
	});

	it('keeps the final arguments of a hosted call that started with none', async () => {
		const mcp: JsonObject = {
			type: 'mcp_call',
			id: 'mcp_1',
			server_label: 'github',
			name: 'issue_read',
			arguments: '{"issue":7}',
			output: '[]'
		};
		const t = setup([
			sseResponse([
				added({ ...mcp, arguments: '', output: null }),
				done(mcp),
				completed(reply('r1', [mcp, message('Read it.')]))
			])
		]);
		t.say('user', 'Read issue 7', 0, 900);
		t.delegate('item_1');
		await t.idle();
		expect(t.calls()[0]).toMatchObject({
			name: 'github.issue_read',
			status: 'done',
			args: { issue: 7 }
		});
	});
});
