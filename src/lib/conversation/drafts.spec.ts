import { describe, expect, it } from 'vitest';
import type { BackendEnvelope, JsonObject } from '#lib/live/index.ts';
import type { IssueDraft } from '#lib/store/index.ts';
import { createdIssue, DraftBook } from './drafts';

function setup() {
	const saved: IssueDraft[] = [];
	let changes = 0;
	const book = new DraftBook({
		conversationId: 'c1',
		sinceStart: () => 1000,
		save: (d) => (saved.push(d), Promise.resolve()),
		onChange: () => changes++
	});
	return { book, saved, changes: () => changes };
}

const mcpDone = (item: JsonObject): BackendEnvelope => ({
	eventType: 'response.output_item.done',
	event: { type: 'response.output_item.done', item },
	item: { type: 'mcp_call', id: 'm1', server_label: 'github', ...item }
});

const create = (title: string, output: unknown, extra: JsonObject = {}) =>
	mcpDone({
		name: 'issue_write',
		arguments: JSON.stringify({ method: 'create', owner: 'acme', repo: 'beta', title, ...extra }),
		output: output as JsonObject
	});

describe('DraftBook', () => {
	it('adds numbered drafts and saves them', async () => {
		const t = setup();
		const added = t.book.add('acme/beta', [
			{ title: ' Login page ', body: 'Form', labels: ['ui', ' '] },
			{ title: 'API', body: '', labels: [] }
		]);
		t.book.add('acme/beta', [{ title: 'Docs', body: '', labels: [] }]);
		await t.book.flush();
		expect(added.map((d) => [d.id, d.title, d.labels])).toEqual([
			['D1', 'Login page', ['ui']],
			['D2', 'API', []]
		]);
		expect(t.book.list().map((d) => d.id)).toEqual(['D1', 'D2', 'D3']);
		expect(t.saved).toHaveLength(3);
		expect(t.book.list()[0]).toMatchObject({ status: 'draft', atMs: 1000, conversationId: 'c1' });
	});

	it('links a draft to the issue created with the same title', async () => {
		const t = setup();
		t.book.add('acme/beta', [{ title: 'Login page', body: '', labels: [] }]);
		const before = t.book.list()[0];
		t.book.observe(
			create(
				'login  PAGE',
				JSON.stringify({ number: 12, html_url: 'https://github.com/acme/beta/issues/12' })
			)
		);
		await t.book.flush();
		expect(t.book.list()[0]).toMatchObject({
			status: 'created',
			number: 12,
			url: 'https://github.com/acme/beta/issues/12'
		});
		expect(before.status).toBe('draft');
		expect(t.saved.at(-1)?.status).toBe('created');
	});

	it('ignores updates, failures, other repos and other titles', () => {
		const t = setup();
		t.book.add('acme/beta', [{ title: 'Login page', body: '', labels: [] }]);
		t.book.observe(create('Login page', '{"number":1}', { method: 'update', issue_number: 1 }));
		t.book.observe(
			mcpDone({ name: 'issue_write', arguments: '{"title":"Login page"}', error: 'Not Found' })
		);
		t.book.observe(create('Login page', '{"number":2}', { owner: 'other' }));
		t.book.observe(create('Something else', '{"number":3}'));
		expect(t.book.list()[0].status).toBe('draft');
	});

	it('links the newest draft when the model drafted a revised list', () => {
		const t = setup();
		t.book.add('acme/beta', [{ title: 'Login page', body: 'old', labels: [] }]);
		t.book.add('acme/beta', [{ title: 'Login page', body: 'new', labels: [] }]);
		t.book.observe(create('Login page', '{"number":7}'));
		expect(t.book.list().map((d) => [d.id, d.status])).toEqual([
			['D1', 'draft'],
			['D2', 'created']
		]);
	});

	it('only counts calls from the GitHub server', () => {
		const t = setup();
		t.book.add('acme/beta', [{ title: 'Login page', body: '', labels: [] }]);
		const other = create('Login page', '{"number":7}');
		t.book.observe({ ...other, item: { ...other.item, server_label: 'jira' } });
		expect(t.book.list()[0].status).toBe('draft');
	});

	it('links only one draft per created issue', () => {
		const t = setup();
		t.book.add('acme/beta', [
			{ title: 'Same', body: '', labels: [] },
			{ title: 'Same', body: '', labels: [] }
		]);
		t.book.observe(create('Same', '{"number":4}'));
		expect(t.book.list().map((d) => d.status)).toEqual(['created', 'draft']);
	});
});

describe('createdIssue', () => {
	it('reads JSON, API links and plain text links', () => {
		expect(
			createdIssue('{"number":5,"url":"https://api.github.com/repos/a/b/issues/5"}', 'a/b')
		).toEqual({
			number: 5,
			url: 'https://github.com/a/b/issues/5'
		});
		expect(createdIssue('Created https://github.com/a/b/issues/9 for you', 'a/b')).toEqual({
			number: 9,
			url: 'https://github.com/a/b/issues/9'
		});
		expect(createdIssue('{"id":"x","url":"https://github.com/a/b/issues/3"}', 'a/b')).toEqual({
			number: 3,
			url: 'https://github.com/a/b/issues/3'
		});
		expect(createdIssue('ok', 'a/b')).toBeUndefined();
		expect(createdIssue({ number: 8 }, 'a/b')).toEqual({
			number: 8,
			url: 'https://github.com/a/b/issues/8'
		});
	});

	it('never keeps a link that is not a GitHub issue link', () => {
		expect(createdIssue('{"number":5,"html_url":"javascript:alert(1)"}', 'a/b')).toEqual({
			number: 5,
			url: 'https://github.com/a/b/issues/5'
		});
		expect(createdIssue('{"url":"https://evil.example/x"}', 'a/b')).toBeUndefined();
		expect(
			createdIssue('{"html_url":"javascript:x//https://github.com/a/b/issues/2"}', 'a/b')
		).toEqual({ number: 2, url: 'https://github.com/a/b/issues/2' });
	});

	it('takes the link from the URL fields, not from a body that mentions another issue', () => {
		expect(
			createdIssue('{"number":6,"body":"See https://github.com/a/b/issues/1"}', 'a/b')
		).toEqual({ number: 6, url: 'https://github.com/a/b/issues/6' });
		expect(
			createdIssue('{"number":6,"html_url":"https://github.com/a/b/issues/1"}', 'a/b')
		).toEqual({ number: 6, url: 'https://github.com/a/b/issues/6' });
	});
});
