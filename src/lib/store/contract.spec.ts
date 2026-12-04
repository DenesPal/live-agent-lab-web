import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PROJECT_INSTRUCTIONS } from '#lib/prompts/default-instructions.ts';
import { createIndexedDbStore } from './indexeddb';
import { createMemoryStore } from './memory';
import {
	DEFAULT_PROJECT_ID,
	DEFAULT_SETTINGS,
	DEFAULT_UI_PREFS,
	SIDEBAR_WIDTH_DEFAULT,
	SIDEBAR_WIDTH_MAX,
	SIDEBAR_WIDTH_MIN,
	defaultProject,
	type Conversation,
	type IssueCard,
	type IssueDraft,
	type Store,
	type ToolCall,
	type TranscriptFragment,
	type UiPrefs
} from './types';

let dbCounter = 0;
const implementations: [string, () => Store][] = [
	['memory', createMemoryStore],
	['indexeddb', () => createIndexedDbStore(`contract-${++dbCounter}`)]
];

const conversation = (id: string, startedAt: number, projectId = 'default'): Conversation => ({
	id,
	projectId,
	startedAt
});
const fragment = (
	conversationId: string,
	seq: number,
	text: string,
	speaker: TranscriptFragment['speaker'] = 'user'
): TranscriptFragment => ({
	conversationId,
	seq,
	speaker,
	startMs: seq * 1000,
	endMs: seq * 1000 + 500,
	text
});

describe.each(implementations)('Store contract: %s', (_name, create) => {
	it('returns default settings when nothing is saved', async () => {
		expect(await create().getSettings()).toEqual(DEFAULT_SETTINGS);
	});

	it('saves and reads settings', async () => {
		const store = create();
		await store.saveSettings({ ...DEFAULT_SETTINGS, openaiKey: 'test-key', voiceModel: 'm' });
		const s = await store.getSettings();
		expect(s.openaiKey).toBe('test-key');
		expect(s.voiceModel).toBe('m');
		expect(s.reasoningModel).toBe(DEFAULT_SETTINGS.reasoningModel);
	});

	it('defaults the conversation language to English, also when a blank one was saved', async () => {
		expect(DEFAULT_SETTINGS.conversationLanguage).toBe('English');
		const store = create();
		await store.saveSettings({ ...DEFAULT_SETTINGS, conversationLanguage: '' });
		expect((await store.getSettings()).conversationLanguage).toBe('English');
		await store.saveSettings({ ...DEFAULT_SETTINGS, conversationLanguage: '  ' });
		expect((await store.getSettings()).conversationLanguage).toBe('English');
		await store.saveSettings({ ...DEFAULT_SETTINGS, conversationLanguage: 'Hungarian' });
		expect((await store.getSettings()).conversationLanguage).toBe('Hungarian');
	});

	it('fills in settings fields added after they were saved', async () => {
		const store = create();
		const partial: Record<string, unknown> = { ...DEFAULT_SETTINGS };
		delete partial.apiBase;
		await store.saveSettings(partial as never);
		expect((await store.getSettings()).apiBase).toBe(DEFAULT_SETTINGS.apiBase);
	});

	it('does not keep references to caller objects', async () => {
		const store = create();
		const c = conversation('a', 1);
		await store.saveConversation(c);
		c.summary = 'changed after save';
		expect((await store.getConversation('a'))?.summary).toBeUndefined();
	});

	it('lists conversations newest first', async () => {
		const store = create();
		await store.saveConversation(conversation('old', 100));
		await store.saveConversation(conversation('new', 300));
		await store.saveConversation(conversation('mid', 200));
		expect((await store.listConversations()).map((c) => c.id)).toEqual(['new', 'mid', 'old']);
	});

	it('updates a conversation in place', async () => {
		const store = create();
		await store.saveConversation(conversation('a', 1));
		await store.saveConversation({ ...conversation('a', 1), endedAt: 5, usage: { total: 3 } });
		expect(await store.listConversations()).toEqual([
			{ id: 'a', projectId: 'default', startedAt: 1, endedAt: 5, usage: { total: 3 } }
		]);
		expect(await store.getConversation('missing')).toBeUndefined();
	});

	it('upserts fragments and lists them by seq per conversation', async () => {
		const store = create();
		await store.saveFragment(fragment('a', 1, 'hi', 'assistant'));
		await store.saveFragment(fragment('a', 0, 'hel'));
		await store.saveFragment(fragment('a', 0, 'hello'));
		await store.saveFragment(fragment('b', 0, 'other'));
		for (let seq = 2; seq <= 11; seq++) await store.saveFragment(fragment('a', seq, `t${seq}`));
		const list = await store.listFragments('a');
		expect(list.map((f) => f.seq)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
		expect(list[0].text).toBe('hello');
		expect(list[1].speaker).toBe('assistant');
		expect(await store.listFragments('none')).toEqual([]);
	});

	it('orders conversations with equal start times by id', async () => {
		const store = create();
		await store.saveConversation(conversation('b', 5));
		await store.saveConversation(conversation('c', 5));
		await store.saveConversation(conversation('a', 5));
		expect((await store.listConversations()).map((c) => c.id)).toEqual(['a', 'b', 'c']);
	});

	it('merges concurrent conversation patches without losing fields', async () => {
		const store = create();
		await store.saveConversation(conversation('a', 1));
		const [x, y] = await Promise.all([
			store.updateConversation('a', { endedAt: 9, endReason: 'stopped' }),
			store.updateConversation('a', { summary: 'We planned.' })
		]);
		expect(x?.endedAt).toBe(9);
		expect(y?.summary).toBe('We planned.');
		expect(await store.getConversation('a')).toEqual({
			id: 'a',
			projectId: 'default',
			startedAt: 1,
			endedAt: 9,
			endReason: 'stopped',
			summary: 'We planned.'
		});
		expect(await store.updateConversation('missing', { summary: 'x' })).toBeUndefined();
		expect(await store.getConversation('missing')).toBeUndefined();
	});

	it('deletes a conversation with its fragments only', async () => {
		const store = create();
		await store.saveConversation(conversation('a', 1));
		await store.saveConversation(conversation('b', 2));
		await store.saveFragment(fragment('a', 0, 'x'));
		await store.saveFragment(fragment('b', 0, 'y'));
		await store.deleteConversation('a');
		expect((await store.listConversations()).map((c) => c.id)).toEqual(['b']);
		expect(await store.listFragments('a')).toEqual([]);
		expect(await store.listFragments('b')).toHaveLength(1);
	});

	it('creates the default project when there is none', async () => {
		const store = create();
		const projects = await store.listProjects();
		expect(projects.map((p) => p.id)).toEqual([DEFAULT_PROJECT_ID]);
		expect(await store.listProjects()).toHaveLength(1);
	});

	it('saves projects, lists them oldest first and filters conversations', async () => {
		const store = create();
		await store.listProjects();
		await store.saveProject({
			...defaultProject(),
			id: 'p2',
			name: 'Two',
			createdAt: Date.now() + 10
		});
		await store.saveProject({
			...defaultProject(),
			id: 'p1',
			name: 'One',
			createdAt: Date.now() + 5
		});
		expect((await store.listProjects()).map((p) => p.id)).toEqual([DEFAULT_PROJECT_ID, 'p1', 'p2']);
		expect((await store.getProject('p1'))?.name).toBe('One');
		await store.saveConversation(conversation('a', 1, 'p1'));
		await store.saveConversation(conversation('b', 2, 'p2'));
		await store.saveConversation(conversation('c', 3, 'p1'));
		expect((await store.listConversations('p1')).map((c) => c.id)).toEqual(['c', 'a']);
		expect((await store.listConversations()).map((c) => c.id)).toEqual(['c', 'b', 'a']);
	});

	it('deletes a project with its conversations', async () => {
		const store = create();
		await store.saveProject({ ...defaultProject(), id: 'p1', name: 'One', createdAt: 1 });
		await store.saveConversation(conversation('a', 1, 'p1'));
		await store.saveConversation(conversation('b', 2, 'default'));
		await store.saveFragment(fragment('a', 0, 'x'));
		await store.deleteProject('p1');
		expect(await store.getProject('p1')).toBeUndefined();
		expect((await store.listConversations()).map((c) => c.id)).toEqual(['b']);
		expect(await store.listFragments('a')).toEqual([]);
	});

	it('returns empty memory, then saves global and project memory separately', async () => {
		const store = create();
		expect(await store.getMemory('global')).toEqual({ scope: 'global', body: '', updatedAt: 0 });
		await store.saveMemory({ scope: 'global', body: '- likes short answers', updatedAt: 5 });
		await store.saveMemory({ scope: 'p1', body: '- uses SvelteKit', updatedAt: 6 });
		expect((await store.getMemory('global')).body).toBe('- likes short answers');
		expect((await store.getMemory('p1')).body).toBe('- uses SvelteKit');
		await store.deleteProject('p1');
		expect((await store.getMemory('p1')).body).toBe('');
		expect((await store.getMemory('global')).body).toBe('- likes short answers');
	});

	it('appends to memory atomically, even when calls overlap', async () => {
		const store = create();
		const add = (note: string) => (body: string) => `${body}${note}\n`;
		await Promise.all([
			store.updateMemory('p1', add('- a'), 1),
			store.updateMemory('p1', add('- b'), 2),
			store.updateMemory('p1', add('- c'), 3)
		]);
		const { body } = await store.getMemory('p1');
		expect(body.split('\n').filter(Boolean).sort()).toEqual(['- a', '- b', '- c']);
	});

	it('saves tool calls per conversation and deletes them with it', async () => {
		const store = create();
		await store.saveProject({ ...defaultProject(), id: 'p1', name: 'One', createdAt: 1 });
		await store.saveConversation({ ...conversation('a', 1), projectId: 'p1' });
		await store.saveConversation(conversation('b', 2));
		const call = (conversationId: string, callId: string, startMs: number): ToolCall => ({
			conversationId,
			callId,
			name: 'save_memory',
			kind: 'function',
			args: { scope: 'project', text: 'x' },
			status: 'running',
			label: 'Saving…',
			startMs
		});
		await store.saveToolCall(call('a', 'c2', 20));
		await store.saveToolCall(call('a', 'c1', 10));
		await store.saveToolCall(call('b', 'c1', 5));
		await store.saveToolCall({ ...call('a', 'c1', 10), status: 'done', result: { ok: true } });
		expect((await store.listToolCalls('a')).map((t) => [t.callId, t.status])).toEqual([
			['c1', 'done'],
			['c2', 'running']
		]);
		await store.deleteConversation('b');
		expect(await store.listToolCalls('b')).toEqual([]);
		await store.deleteProject('p1');
		expect(await store.listToolCalls('a')).toEqual([]);
	});

	it('saves issue drafts per conversation and deletes them with it', async () => {
		const store = create();
		await store.saveConversation(conversation('a', 1));
		const draft = (id: string, atMs: number): IssueDraft => ({
			conversationId: 'a',
			id,
			repo: 'o/r',
			title: `Issue ${id}`,
			body: '',
			labels: [],
			status: 'draft',
			atMs
		});
		await store.saveDraft(draft('D10', 5));
		await store.saveDraft(draft('D2', 5));
		await store.saveDraft(draft('D1', 1));
		await store.saveDraft({ ...draft('D1', 1), status: 'created', number: 7 });
		expect((await store.listDrafts('a')).map((d) => [d.id, d.status])).toEqual([
			['D1', 'created'],
			['D2', 'draft'],
			['D10', 'draft']
		]);
		await store.deleteConversation('a');
		expect(await store.listDrafts('a')).toEqual([]);
	});

	it('saves issue cards per conversation and deletes them with it', async () => {
		const store = create();
		await store.saveConversation({ ...conversation('a', 1), projectId: 'p1' });
		await store.saveConversation(conversation('b', 2));
		const card = (conversationId: string, id: string, atMs: number): IssueCard => ({
			conversationId,
			id,
			repo: 'o/r',
			number: 7,
			url: 'https://github.com/o/r/issues/7',
			title: `Issue ${id}`,
			body: '',
			labels: [],
			state: 'open',
			origin: 'read',
			assignees: [],
			atMs
		});
		await store.saveIssueCard(card('a', 'I10', 5));
		await store.saveIssueCard(card('a', 'I2', 5));
		await store.saveIssueCard(card('a', 'I1', 1));
		await store.saveIssueCard(card('b', 'I1', 1));
		await store.saveIssueCard({ ...card('a', 'I1', 1), state: 'closed' });
		expect((await store.listIssueCards('a')).map((c) => [c.id, c.state])).toEqual([
			['I1', 'closed'],
			['I2', 'open'],
			['I10', 'open']
		]);
		await store.deleteConversation('b');
		expect(await store.listIssueCards('b')).toEqual([]);
		await store.deleteProject('p1');
		expect(await store.listIssueCards('a')).toEqual([]);
	});

	describe('usage totals (#124)', () => {
		const luna = {
			model: 'gpt-6-luna',
			requests: 1,
			inputTokens: 100,
			cachedInputTokens: 10,
			outputTokens: 5,
			reasoningTokens: 1,
			webSearchCalls: 0
		};
		const delta = {
			conversations: 1,
			voice: { model: 'gpt-live-1.1', activeSeconds: 60, standbySeconds: 10 },
			reasoning: [luna]
		};

		it('starts empty', async () => {
			expect(await create().getUsageTotals()).toEqual({
				since: 0,
				conversations: 0,
				voice: [],
				reasoning: [],
				summary: []
			});
		});

		it('sums deltas per model and remembers when counting began', async () => {
			const store = create();
			await store.addUsageTotals(delta, 500);
			await store.addUsageTotals({ ...delta, summary: [luna] }, 900);
			expect(await store.getUsageTotals()).toEqual({
				since: 500,
				conversations: 2,
				voice: [{ model: 'gpt-live-1.1', sessions: 2, activeSeconds: 120, standbySeconds: 20 }],
				reasoning: [
					{
						...luna,
						requests: 2,
						inputTokens: 200,
						cachedInputTokens: 20,
						outputTokens: 10,
						reasoningTokens: 2
					}
				],
				summary: [luna]
			});
		});

		it('counts a conversation once', async () => {
			const store = create();
			await store.saveConversation(conversation('a', 1));
			await store.addUsageTotals(delta, 500, 'a');
			const again = await store.addUsageTotals(delta, 600, 'a');
			expect(again.conversations).toBe(1);
			expect((await store.getConversation('a'))?.usageCounted).toBe(true);
			// A conversation that is gone still counts (nothing to mark), without a conversation id it always does.
			await store.addUsageTotals(delta, 700, 'gone');
			expect((await store.getUsageTotals()).conversations).toBe(2);
		});

		it('keeps the totals when a conversation is deleted, and starts over on reset', async () => {
			const store = create();
			await store.saveConversation(conversation('a', 1));
			await store.addUsageTotals(delta, 500, 'a');
			await store.deleteConversation('a');
			expect((await store.getUsageTotals()).conversations).toBe(1);
			expect(await store.resetUsageTotals(800)).toEqual({
				since: 800,
				conversations: 0,
				voice: [],
				reasoning: [],
				summary: []
			});
			expect((await store.getUsageTotals()).since).toBe(800);
		});

		it('is cleared with everything else', async () => {
			const store = create();
			await store.addUsageTotals(delta, 500);
			await store.clearAll();
			expect((await store.getUsageTotals()).conversations).toBe(0);
		});
	});

	it('keeps interface preferences apart from the settings, and defaults them (#158)', async () => {
		const store = create();
		expect(await store.getUiPrefs()).toEqual(DEFAULT_UI_PREFS);
		await store.saveUiPrefs({ sidebarHidden: true, sidebarWidth: 340 });
		expect(await store.getUiPrefs()).toEqual({ sidebarHidden: true, sidebarWidth: 340 });
		expect(await store.getSettings()).toEqual(DEFAULT_SETTINGS);
		await store.saveSettings({ ...DEFAULT_SETTINGS, openaiKey: 'k' });
		expect(await store.getUiPrefs()).toEqual({ sidebarHidden: true, sidebarWidth: 340 });
		await store.saveUiPrefs({ sidebarHidden: false, sidebarWidth: 340 });
		expect(await store.getUiPrefs()).toEqual({ sidebarHidden: false, sidebarWidth: 340 });
	});

	it('holds a stored sidebar width to the limits, and ignores nonsense (#170)', async () => {
		const store = create();
		await store.saveUiPrefs({ sidebarHidden: false, sidebarWidth: 5000 });
		expect((await store.getUiPrefs()).sidebarWidth).toBe(SIDEBAR_WIDTH_MAX);
		await store.saveUiPrefs({ sidebarHidden: false, sidebarWidth: 10 });
		expect((await store.getUiPrefs()).sidebarWidth).toBe(SIDEBAR_WIDTH_MIN);
		await store.saveUiPrefs({ sidebarHidden: false, sidebarWidth: Number.NaN });
		expect((await store.getUiPrefs()).sidebarWidth).toBe(SIDEBAR_WIDTH_DEFAULT);
		// A record from before the width existed (#158) keeps its other value.
		await store.saveUiPrefs({ sidebarHidden: true } as UiPrefs);
		expect(await store.getUiPrefs()).toEqual({
			sidebarHidden: true,
			sidebarWidth: SIDEBAR_WIDTH_DEFAULT
		});
	});

	it('clears all data', async () => {
		const store = create();
		await store.saveSettings({ ...DEFAULT_SETTINGS, openaiKey: 'k' });
		await store.saveUiPrefs({ sidebarHidden: true, sidebarWidth: 400 });
		await store.saveConversation(conversation('a', 1));
		await store.saveFragment(fragment('a', 0, 'x'));
		await store.saveMemory({ scope: 'global', body: 'x', updatedAt: 1 });
		await store.clearAll();
		expect((await store.getMemory('global')).body).toBe('');
		expect(await store.getSettings()).toEqual(DEFAULT_SETTINGS);
		expect(await store.getUiPrefs()).toEqual(DEFAULT_UI_PREFS);
		expect(await store.listConversations()).toEqual([]);
		expect(await store.listFragments('a')).toEqual([]);
	});
});

describe('IndexedDB store persistence', () => {
	it('keeps data after the connection is closed and reopened (page reload)', async () => {
		const name = 'persistence-test';
		const first = createIndexedDbStore(name);
		await first.saveConversation(conversation('a', 1));
		await first.saveFragment(fragment('a', 0, 'kept'));
		first.close();
		const second = createIndexedDbStore(name);
		expect(await second.getConversation('a')).toEqual(conversation('a', 1));
		expect((await second.listFragments('a'))[0].text).toBe('kept');
		second.close();
	});

	it('reopens after close', async () => {
		const store = createIndexedDbStore('reopen-test');
		await store.saveConversation(conversation('a', 1));
		store.close();
		expect(await store.getConversation('a')).toEqual(conversation('a', 1));
	});
});

describe('IndexedDB schema upgrade v1 → v2', () => {
	it('moves M1 conversations into the default project', async () => {
		const { openDB } = await import('idb');
		const name = 'upgrade-test';
		// Schema v1 as shipped in #5.
		const v1 = await openDB(name, 1, {
			upgrade(db) {
				db.createObjectStore('kv');
				const c = db.createObjectStore('conversations', { keyPath: 'id' });
				c.createIndex('startedAt', 'startedAt');
				db.createObjectStore('fragments', { keyPath: ['conversationId', 'seq'] });
			}
		});
		await v1.put('conversations', { id: 'old', startedAt: 1 });
		await v1.put('fragments', fragment('old', 0, 'kept'));
		v1.close();

		const store = createIndexedDbStore(name);
		expect((await store.listProjects()).map((p) => p.id)).toEqual([DEFAULT_PROJECT_ID]);
		expect(await store.listConversations(DEFAULT_PROJECT_ID)).toEqual([
			{ id: 'old', startedAt: 1, projectId: DEFAULT_PROJECT_ID }
		]);
		expect((await store.listFragments('old'))[0].text).toBe('kept');
	});
});

describe('IndexedDB schema upgrade v2 → v3', () => {
	it('adds memory and keeps projects and conversations', async () => {
		const { openDB } = await import('idb');
		const name = 'upgrade-test-v2';
		// Schema v2 as shipped in #11.
		const v2 = await openDB(name, 2, {
			upgrade(db) {
				db.createObjectStore('kv');
				const c = db.createObjectStore('conversations', { keyPath: 'id' });
				c.createIndex('startedAt', 'startedAt');
				c.createIndex('projectId', 'projectId');
				db.createObjectStore('fragments', { keyPath: ['conversationId', 'seq'] });
				db.createObjectStore('projects', { keyPath: 'id' });
			}
		});
		await v2.put('projects', { ...defaultProject(), id: 'p1', name: 'Beta' });
		await v2.put('conversations', { id: 'c', projectId: 'p1', startedAt: 1 });
		v2.close();

		const store = createIndexedDbStore(name);
		expect((await store.listProjects()).map((p) => p.name)).toEqual(['Beta']);
		expect((await store.listConversations('p1')).map((c) => c.id)).toEqual(['c']);
		expect((await store.getMemory('p1')).body).toBe('');
		await store.saveMemory({ scope: 'p1', body: '- kept', updatedAt: 1 });
		expect((await store.getMemory('p1')).body).toBe('- kept');
	});
});

describe('IndexedDB schema upgrade v3 → v4', () => {
	it('adds tool calls and keeps memory', async () => {
		const { openDB } = await import('idb');
		const name = 'upgrade-test-v3';
		// Schema v3 as shipped in #12.
		const v3 = await openDB(name, 3, {
			upgrade(db) {
				db.createObjectStore('kv');
				const c = db.createObjectStore('conversations', { keyPath: 'id' });
				c.createIndex('startedAt', 'startedAt');
				c.createIndex('projectId', 'projectId');
				db.createObjectStore('fragments', { keyPath: ['conversationId', 'seq'] });
				db.createObjectStore('projects', { keyPath: 'id' });
				db.createObjectStore('memory', { keyPath: 'scope' });
			}
		});
		await v3.put('memory', { scope: 'global', body: '- kept', updatedAt: 1 });
		v3.close();

		const store = createIndexedDbStore(name);
		expect((await store.getMemory('global')).body).toBe('- kept');
		expect(await store.listToolCalls('c')).toEqual([]);
	});
});

describe('IndexedDB schema upgrade v5 → v6', () => {
	it('adds issue cards and keeps drafts', async () => {
		const { openDB } = await import('idb');
		const name = 'upgrade-test-v5';
		// Schema v5 as shipped in #17.
		const v5 = await openDB(name, 5, {
			upgrade(db) {
				db.createObjectStore('kv');
				const c = db.createObjectStore('conversations', { keyPath: 'id' });
				c.createIndex('startedAt', 'startedAt');
				c.createIndex('projectId', 'projectId');
				db.createObjectStore('fragments', { keyPath: ['conversationId', 'seq'] });
				db.createObjectStore('projects', { keyPath: 'id' });
				db.createObjectStore('memory', { keyPath: 'scope' });
				db.createObjectStore('toolCalls', { keyPath: ['conversationId', 'callId'] });
				db.createObjectStore('drafts', { keyPath: ['conversationId', 'id'] });
			}
		});
		await v5.put('drafts', {
			conversationId: 'c',
			id: 'D1',
			repo: 'o/r',
			title: 'Kept',
			body: '',
			labels: [],
			status: 'draft',
			atMs: 0
		});
		v5.close();

		const store = createIndexedDbStore(name);
		expect((await store.listDrafts('c')).map((d) => d.title)).toEqual(['Kept']);
		expect(await store.listIssueCards('c')).toEqual([]);
	});
});

describe('IndexedDB schema upgrade v7 → v8', () => {
	it('gives projects without instructions the default ones and keeps written ones', async () => {
		const { openDB } = await import('idb');
		const name = 'upgrade-test-v7';
		// Schema v7 as shipped in #124.
		const v7 = await openDB(name, 7, {
			upgrade(db) {
				db.createObjectStore('kv');
				const c = db.createObjectStore('conversations', { keyPath: 'id' });
				c.createIndex('startedAt', 'startedAt');
				c.createIndex('projectId', 'projectId');
				db.createObjectStore('fragments', { keyPath: ['conversationId', 'seq'] });
				db.createObjectStore('projects', { keyPath: 'id' });
				db.createObjectStore('memory', { keyPath: 'scope' });
				db.createObjectStore('toolCalls', { keyPath: ['conversationId', 'callId'] });
				db.createObjectStore('drafts', { keyPath: ['conversationId', 'id'] });
				db.createObjectStore('issueCards', { keyPath: ['conversationId', 'id'] });
				db.createObjectStore('usageTotals');
			}
		});
		const old = { ...defaultProject(), repos: [], createdAt: 1 };
		await v7.put('projects', { ...old, id: 'empty', name: 'Empty', instructions: '' });
		await v7.put('projects', { ...old, id: 'blank', name: 'Blank', instructions: '  \n' });
		await v7.put('projects', { ...old, id: 'own', name: 'Own', instructions: 'Review contracts.' });
		v7.close();

		const store = createIndexedDbStore(name);
		const byId = async (id: string) => (await store.getProject(id))?.instructions;
		expect(await byId('empty')).toBe(DEFAULT_PROJECT_INSTRUCTIONS);
		expect(await byId('blank')).toBe(DEFAULT_PROJECT_INSTRUCTIONS);
		expect(await byId('own')).toBe('Review contracts.');
		// Cleared afterwards on purpose: stays empty on later opens.
		await store.saveProject({ ...old, id: 'empty', name: 'Empty', instructions: '' });
		store.close();
		expect(await createIndexedDbStore(name).getProject('empty')).toMatchObject({
			instructions: ''
		});
	});
});
