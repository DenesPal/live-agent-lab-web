// In-memory Store, for tests and as a fallback when IndexedDB is unavailable.
/* eslint-disable @typescript-eslint/require-await -- synchronous implementation of an async interface */
import {
	byNewest,
	toPlain,
	withDefaults,
	type Conversation,
	type Settings,
	type Store,
	type TranscriptFragment
} from './types';

export function createMemoryStore(): Store {
	let settings: Partial<Settings> | undefined;
	const conversations = new Map<string, Conversation>();
	const fragments = new Map<string, TranscriptFragment>();
	/** Every collection, so clearAll can't miss one added later. */
	const collections: Map<string, unknown>[] = [conversations, fragments];
	const fragmentKey = (conversationId: string, seq: number) => `${conversationId}\u0000${seq}`;

	return {
		async getSettings() {
			return withDefaults(settings && toPlain(settings));
		},
		async saveSettings(s) {
			settings = toPlain(s);
		},
		async listConversations() {
			return [...conversations.values()].sort(byNewest).map((c) => toPlain(c));
		},
		async getConversation(id) {
			const c = conversations.get(id);
			return c && toPlain(c);
		},
		async saveConversation(c) {
			conversations.set(c.id, toPlain(c));
		},
		async updateConversation(id, patch) {
			const current = conversations.get(id);
			if (!current) return undefined;
			const next = toPlain({ ...current, ...patch, id });
			conversations.set(id, next);
			return toPlain(next);
		},
		async deleteConversation(id) {
			conversations.delete(id);
			for (const [key, f] of fragments) if (f.conversationId === id) fragments.delete(key);
		},
		async saveFragment(f) {
			if (!Number.isInteger(f.seq)) throw new TypeError('seq must be an integer');
			fragments.set(fragmentKey(f.conversationId, f.seq), toPlain(f));
		},
		async listFragments(conversationId) {
			return [...fragments.values()]
				.filter((f) => f.conversationId === conversationId)
				.sort((a, b) => a.seq - b.seq)
				.map((f) => toPlain(f));
		},
		async clearAll() {
			settings = undefined;
			for (const c of collections) c.clear();
		}
	};
}
