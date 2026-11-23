import { describe, expect, it } from 'vitest';
import { fakeEnv } from '#lib/live/fakes.ts';
import { createSession } from '#lib/live/session.ts';
import type { BackendEnvelope, JsonObject } from '#lib/live/index.ts';
import { DEFAULT_SETTINGS, defaultProject, type IssueCard } from '#lib/store/index.ts';
import { createMemoryStore } from '#lib/store/memory.ts';
import { draftIssuesTool } from '#lib/tools/draft-issues.ts';
import { createRegistry } from '#lib/tools/registry.ts';
import { showIssueTool } from '#lib/tools/show-issue.ts';
import { ConversationRecorder, type RecorderSnapshot } from './recorder';
import { IssueBook, issueFromOutput } from './issue-cards';

const issueJson = (over: Record<string, unknown> = {}) =>
	JSON.stringify({
		number: 12,
		title: 'Login page',
		body: 'Build the **form**',
		state: 'open',
		labels: ['ui', { name: 'bug' }],
		assignees: [{ login: 'ada' }],
		user: { login: 'geezer' },
		html_url: 'https://github.com/acme/beta/issues/12',
		...over
	});

const done = (item: JsonObject): BackendEnvelope => ({
	eventType: 'response.output_item.done',
	event: { type: 'response.output_item.done', item },
	item
});

const read = (output: unknown, args: Record<string, unknown> = {}): BackendEnvelope =>
	done({
		type: 'mcp_call',
		id: 'm1',
		server_label: 'github',
		name: 'issue_read',
		arguments: JSON.stringify({
			method: 'get',
			owner: 'acme',
			repo: 'beta',
			issue_number: 12,
			...args
		}),
		output: output as JsonObject
	});

const create = (
	title: string,
	output: unknown,
	args: Record<string, unknown> = {}
): BackendEnvelope =>
	done({
		type: 'mcp_call',
		id: `create-${title}`,
		server_label: 'github',
		name: 'issue_write',
		arguments: JSON.stringify({
			method: 'create',
			owner: 'acme',
			repo: 'beta',
			title,
			body: 'Details',
			labels: ['ui'],
			...args
		}),
		output: output as JsonObject
	});

function book() {
	const saved: IssueCard[] = [];
	const b = new IssueBook({
		conversationId: 'c1',
		sinceStart: () => 500,
		save: (c) => (saved.push(c), Promise.resolve()),
		onChange: () => {}
	});
	return { b, saved };
}

describe('issueFromOutput', () => {
	it('reads the issue from JSON text, from content blocks and from labels given as objects', () => {
		const expected = {
			number: 12,
			title: 'Login page',
			body: 'Build the **form**',
			state: 'open',
			labels: ['ui', 'bug'],
			assignees: ['ada'],
			author: 'geezer'
		};
		expect(issueFromOutput(issueJson())).toEqual(expected);
		expect(issueFromOutput([{ type: 'text', text: issueJson() }])).toEqual(expected);
		expect(issueFromOutput(JSON.parse(issueJson()))).toEqual(expected);
	});

	it('reads content blocks that arrive as JSON text', () => {
		const wrapped = JSON.stringify([{ type: 'text', text: issueJson() }]);
		expect(issueFromOutput(wrapped)?.title).toBe('Login page');
	});

	it('rejects replies that are not an issue', () => {
		expect(issueFromOutput('Not Found')).toBeUndefined();
		expect(issueFromOutput(issueJson({ title: '' }))).toBeUndefined();
		expect(issueFromOutput(issueJson({ state: 'weird' }))).toBeUndefined();
		expect(issueFromOutput(JSON.stringify([{ title: 'a', state: 'open' }]))).toBeUndefined();
		expect(issueFromOutput(undefined)).toBeUndefined();
	});

	it('keeps a missing body empty and redacts key-like text', () => {
		const issue = issueFromOutput(
			issueJson({ body: null, title: 'Leak ghp_abcdefghijklmnop1234' })
		);
		expect(issue?.body).toBe('');
		expect(issue?.title).not.toContain('ghp_abcdefghijklmnop1234');
	});
});

describe('IssueBook', () => {
	it('shows an issue it has read, as GitHub described it', async () => {
		const { b, saved } = book();
		b.observe(read(issueJson()));
		expect(b.list()).toEqual([]); // reading alone shows nothing
		const shown = b.show('acme/beta', 12);
		await b.flush();
		expect(shown?.added).toBe(true);
		expect(b.list()).toEqual([
			{
				conversationId: 'c1',
				id: 'I1',
				repo: 'acme/beta',
				number: 12,
				url: 'https://github.com/acme/beta/issues/12',
				title: 'Login page',
				body: 'Build the **form**',
				labels: ['ui', 'bug'],
				state: 'open',
				origin: 'read',
				author: 'geezer',
				assignees: ['ada'],
				atMs: 500
			}
		]);
		expect(saved).toHaveLength(1);
	});

	it('does not show an issue that was not read, or read for another number', () => {
		const { b } = book();
		expect(b.show('acme/beta', 12)).toBeUndefined();
		b.observe(read(issueJson({ number: 99 })));
		expect(b.show('acme/beta', 12)).toBeUndefined();
		expect(b.show('acme/beta', 99)).toBeUndefined();
	});

	it('ignores other read methods, other servers and failed calls', () => {
		const { b } = book();
		b.observe(read(issueJson(), { method: 'get_comments' }));
		b.observe({ ...read(issueJson()), item: { ...read(issueJson()).item, server_label: 'jira' } });
		const failed = read(issueJson());
		b.observe({ ...failed, item: { ...failed.item, error: 'Not Found' } });
		expect(b.show('acme/beta', 12)).toBeUndefined();
	});

	it('never builds cards from lists or searches', () => {
		const { b } = book();
		for (const name of ['list_issues', 'search_issues']) {
			b.observe(
				done({
					type: 'mcp_call',
					id: 'l',
					server_label: 'github',
					name,
					arguments: JSON.stringify({ owner: 'acme', repo: 'beta' }),
					output: JSON.stringify({ issues: [JSON.parse(issueJson())] })
				})
			);
		}
		expect(b.show('acme/beta', 12)).toBeUndefined();
		expect(b.list()).toEqual([]);
	});

	it('matches the repo case-insensitively and keeps the spelling it is asked with', () => {
		const { b } = book();
		b.observe(read(issueJson()));
		expect(b.show('Acme/Beta', 12)?.card.repo).toBe('Acme/Beta');
	});

	it('shows the same unchanged issue once, and again when it changed', () => {
		const { b } = book();
		b.observe(read(issueJson()));
		expect(b.show('acme/beta', 12)?.added).toBe(true);
		expect(b.show('acme/beta', 12)).toMatchObject({ added: false, card: { id: 'I1' } });
		b.observe(read(issueJson({ state: 'closed' })));
		expect(b.show('acme/beta', 12)).toMatchObject({
			added: true,
			card: { id: 'I2', state: 'closed' }
		});
		expect(b.list().map((c) => c.state)).toEqual(['open', 'closed']);
	});

	it('gives an issue created without a draft its own card', async () => {
		const { b, saved } = book();
		b.observe(
			create(
				'New thing',
				JSON.stringify({ id: '1', url: 'https://github.com/acme/beta/issues/31' })
			)
		);
		await b.flush();
		expect(b.list()).toMatchObject([
			{
				id: 'I1',
				repo: 'acme/beta',
				number: 31,
				url: 'https://github.com/acme/beta/issues/31',
				title: 'New thing',
				body: 'Details',
				labels: ['ui'],
				state: 'open',
				origin: 'created'
			}
		]);
		expect(saved).toHaveLength(1);
		// The same call delivered twice adds nothing.
		b.observe(
			create('New thing', JSON.stringify({ url: 'https://github.com/acme/beta/issues/31' }))
		);
		expect(b.list()).toHaveLength(1);
	});

	it('does not show a created issue again when it is read back, and drops a read that an update outdated', () => {
		const { b } = book();
		b.observe(
			create('New thing', '{"url":"https://github.com/acme/beta/issues/12"}', {
				body: 'Build the **form**',
				labels: ['ui', 'bug']
			})
		);
		b.observe(read(issueJson({ title: 'New thing', labels: ['ui', 'bug'], assignees: [] })));
		expect(b.show('acme/beta', 12)?.added).toBe(false);
		expect(b.list()).toHaveLength(1);
		b.observe(read(issueJson()));
		b.observe(
			done({
				type: 'mcp_call',
				id: 'u1',
				server_label: 'github',
				name: 'issue_write',
				arguments: JSON.stringify({
					method: 'update',
					owner: 'acme',
					repo: 'beta',
					issue_number: 12,
					state: 'closed'
				}),
				output: '{}'
			})
		);
		expect(b.show('acme/beta', 12)).toBeUndefined();
	});

	it('makes no card for updates, failed creates or replies without a number', () => {
		const { b } = book();
		b.observe(create('X', '{"url":"https://github.com/acme/beta/issues/5"}', { method: 'update' }));
		const failed = create('X', '{"url":"https://github.com/acme/beta/issues/5"}');
		b.observe({ ...failed, item: { ...failed.item, error: 'Forbidden' } });
		b.observe(create('X', 'ok'));
		b.observe(create('X', '{"number":5}', { owner: '../evil' }));
		expect(b.list()).toEqual([]);
	});

	it('rebuilds the link instead of trusting the reply', () => {
		const { b } = book();
		b.observe(create('X', '{"number":5,"html_url":"javascript:alert(1)"}'));
		expect(b.list()[0].url).toBe('https://github.com/acme/beta/issues/5');
	});
});

const settings = { ...DEFAULT_SETTINGS, openaiKey: 'test-key' };
const project = { ...defaultProject(), id: 'p1', name: 'Launch', repos: ['acme/beta'] };

/** A live conversation whose registry has the draft and show tools, as in the app. */
async function liveWithTools() {
	const env = fakeEnv();
	const store = createMemoryStore();
	const snapshots: RecorderSnapshot[] = [];
	let clock = 10_000;
	const recorder = new ConversationRecorder(
		{
			store,
			createSession: (options) => createSession(options, env.deps),
			now: () => (clock += 10),
			newId: () => 'conv_1',
			tools: (p, _s, { drafts, issues }) =>
				createRegistry([
					draftIssuesTool({
						repos: p.repos,
						canCreate: true,
						add: (repo, list) => drafts.add(repo, list)
					}),
					showIssueTool({ repos: p.repos, show: (repo, n) => issues.show(repo, n) })
				])
		},
		(s) => snapshots.push(s)
	);
	await recorder.start(settings, project);
	const dc = env.pc.channels[0];
	dc.open();
	dc.receive({ type: 'session.started', session: { id: 's' } });
	dc.receive({ type: 'session.input_transcript.delta', delta: 'Show me issue 12' });
	const event = (item: JsonObject) =>
		dc.receive({ type: 'response.event', event: { type: 'response.output_item.done', item } });
	return { dc, store, recorder, event, last: () => snapshots.at(-1)! };
}

const mcp = (envelope: BackendEnvelope) => envelope.item as JsonObject;
const showCall = (args: object): JsonObject => ({
	type: 'function_call',
	call_id: 'f1',
	name: 'show_issue',
	arguments: JSON.stringify(args)
});

describe('issue cards in a conversation', () => {
	it('shows a read issue when asked, saves the card and tells the model', async () => {
		const t = await liveWithTools();
		t.event(mcp(read(issueJson())));
		expect(t.last().issueCards).toEqual([]);
		t.event(showCall({ repo: 'acme/beta', number: 12 }));
		await new Promise((r) => setTimeout(r, 0));
		const stopping = t.recorder.stop();
		t.dc.receive({ type: 'session.closed' });
		await stopping;
		expect(t.last().issueCards).toMatchObject([
			{ number: 12, title: 'Login page', origin: 'read' }
		]);
		expect(await t.store.listIssueCards('conv_1')).toHaveLength(1);
		const sent = t.dc.sent.find((e) => e.type === 'response.item.create');
		expect(JSON.stringify(sent)).toContain('on screen as a card');
	});

	it('tells the model to read the issue first when it was not read', async () => {
		const t = await liveWithTools();
		t.event(showCall({ repo: 'acme/beta', number: 12 }));
		expect(t.last().issueCards).toEqual([]);
		expect(t.last().toolCalls[0]).toMatchObject({ status: 'error' });
		expect(t.last().toolCalls[0].error).toContain('issue_read');
	});

	it('makes no card when the model only lists issues', async () => {
		const t = await liveWithTools();
		t.event({
			type: 'mcp_call',
			id: 'l1',
			server_label: 'github',
			name: 'list_issues',
			arguments: JSON.stringify({ owner: 'acme', repo: 'beta' }),
			output: JSON.stringify({ issues: [JSON.parse(issueJson())] })
		});
		expect(t.last().issueCards).toEqual([]);
		expect(t.last().drafts).toEqual([]);
	});

	it('gives a directly created issue a card', async () => {
		const t = await liveWithTools();
		t.event(mcp(create('Direct', '{"url":"https://github.com/acme/beta/issues/40"}')));
		expect(t.last().issueCards).toMatchObject([{ number: 40, title: 'Direct', origin: 'created' }]);
		expect(t.last().drafts).toEqual([]);
	});

	it('keeps the draft flow: a drafted issue updates its draft card and adds no second card', async () => {
		const t = await liveWithTools();
		t.event({
			type: 'function_call',
			call_id: 'f2',
			name: 'draft_issues',
			arguments: JSON.stringify({
				repo: 'acme/beta',
				issues: [{ title: 'Drafted', body: 'b', labels: [] }]
			})
		});
		expect(t.last().drafts).toMatchObject([{ id: 'D1', status: 'draft' }]);
		expect(t.last().issueCards).toEqual([]);
		t.event(mcp(create('Drafted', '{"url":"https://github.com/acme/beta/issues/41"}')));
		expect(t.last().drafts).toMatchObject([{ status: 'created', number: 41 }]);
		expect(t.last().issueCards).toEqual([]);
		// The same call delivered again is still the draft's, never a second card.
		t.event(mcp(create('Drafted', '{"url":"https://github.com/acme/beta/issues/41"}')));
		expect(t.last().issueCards).toEqual([]);
		// A different, undrafted issue still gets a card.
		t.event(mcp(create('Other', '{"url":"https://github.com/acme/beta/issues/42"}')));
		expect(t.last().issueCards).toMatchObject([{ number: 42, origin: 'created' }]);
	});
});
