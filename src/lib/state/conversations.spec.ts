import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryStore } from '#lib/store/memory.ts';
import {
	defaultProject,
	setStoreForTesting,
	StoreError,
	type Conversation,
	type Store
} from '#lib/store/index.ts';

const running = vi.hoisted(() => ({ ids: new Set<string>() }));
vi.mock('#lib/conversation/locks.ts', () => ({
	liveConversationIds: () => Promise.resolve(new Set(running.ids))
}));

import { conversations } from './conversations.svelte.ts';

const conversation = (id: string): Conversation => ({
	id,
	projectId: defaultProject().id,
	startedAt: 1,
	endedAt: 2,
	endReason: 'stopped'
});

let store: Store;

beforeEach(async () => {
	store = createMemoryStore();
	setStoreForTesting(store);
	running.ids = new Set();
	await store.saveConversation(conversation('c1'));
	await store.saveConversation(conversation('c2'));
	await store.saveFragment({
		conversationId: 'c1',
		seq: 0,
		speaker: 'user',
		startMs: 0,
		endMs: 1,
		text: 'hello'
	});
	await conversations.refresh();
});

afterEach(() => setStoreForTesting(undefined));

describe('ConversationsState.remove', () => {
	it('deletes one conversation with its transcript and leaves the others', async () => {
		await conversations.remove('c1');

		expect(conversations.list.map((c) => c.id)).toEqual(['c2']);
		expect(await store.getConversation('c1')).toBeUndefined();
		expect(await store.listFragments('c1')).toEqual([]);
		expect(await store.getConversation('c2')).toBeDefined();
	});

	it('refuses a conversation that is running in some tab, and deletes nothing', async () => {
		running.ids = new Set(['c1']);

		await expect(conversations.remove('c1')).rejects.toBeInstanceOf(StoreError);

		expect(await store.getConversation('c1')).toBeDefined();
		expect(await store.listFragments('c1')).toHaveLength(1);
		expect(conversations.list.map((c) => c.id).sort()).toEqual(['c1', 'c2']);
	});

	it('deletes it once it has stopped', async () => {
		running.ids = new Set(['c1']);
		await expect(conversations.remove('c1')).rejects.toThrow('Stop it first');
		running.ids = new Set();

		await conversations.remove('c1');

		expect(conversations.list.map((c) => c.id)).toEqual(['c2']);
	});
});
