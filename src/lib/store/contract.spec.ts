import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { createIndexedDbStore } from './indexeddb';
import { createMemoryStore } from './memory';
import { DEFAULT_SETTINGS, type Conversation, type Store, type TranscriptFragment } from './types';

let dbCounter = 0;
const implementations: [string, () => Store][] = [
	['memory', createMemoryStore],
	['indexeddb', () => createIndexedDbStore(`contract-${++dbCounter}`)]
];

const conversation = (id: string, startedAt: number): Conversation => ({ id, startedAt });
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
			{ id: 'a', startedAt: 1, endedAt: 5, usage: { total: 3 } }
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

	it('clears all data', async () => {
		const store = create();
		await store.saveSettings({ ...DEFAULT_SETTINGS, openaiKey: 'k' });
		await store.saveConversation(conversation('a', 1));
		await store.saveFragment(fragment('a', 0, 'x'));
		await store.clearAll();
		expect(await store.getSettings()).toEqual(DEFAULT_SETTINGS);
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
