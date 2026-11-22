// IndexedDB Store, via `idb`. Versioned schema; add a case to `upgrade` for
// every new version and never edit an old one.
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import {
	toPlain,
	withDefaults,
	type Conversation,
	type Settings,
	type Store,
	type TranscriptFragment
} from './types';

export const DB_NAME = 'svelte-gpt-live';
export const DB_VERSION = 1;

const SETTINGS_KEY = 'settings';

interface Schema extends DBSchema {
	kv: { key: string; value: Partial<Settings> };
	conversations: {
		key: string;
		value: Conversation;
		indexes: { startedAt: number };
	};
	fragments: {
		key: [string, number];
		value: TranscriptFragment;
		indexes: { conversationId: string };
	};
}

export type Db = IDBPDatabase<Schema>;

export function openStoreDb(name = DB_NAME): Promise<Db> {
	return openDB<Schema>(name, DB_VERSION, {
		upgrade(db, oldVersion) {
			if (oldVersion < 1) {
				db.createObjectStore('kv');
				const conversations = db.createObjectStore('conversations', { keyPath: 'id' });
				conversations.createIndex('startedAt', 'startedAt');
				const fragments = db.createObjectStore('fragments', {
					keyPath: ['conversationId', 'seq']
				});
				fragments.createIndex('conversationId', 'conversationId');
			}
		}
	});
}

export function createIndexedDbStore(name = DB_NAME): Store {
	let dbPromise: Promise<Db> | undefined;
	const db = () => (dbPromise ??= openStoreDb(name));

	return {
		async getSettings() {
			return withDefaults(await (await db()).get('kv', SETTINGS_KEY));
		},
		async saveSettings(s) {
			await (await db()).put('kv', toPlain(s), SETTINGS_KEY);
		},
		async listConversations() {
			const all = await (await db()).getAllFromIndex('conversations', 'startedAt');
			return all.reverse();
		},
		async getConversation(id) {
			return (await db()).get('conversations', id);
		},
		async saveConversation(c) {
			await (await db()).put('conversations', toPlain(c));
		},
		async saveFragment(f) {
			await (await db()).put('fragments', toPlain(f));
		},
		async listFragments(conversationId) {
			// Primary key is [conversationId, seq], so a key range returns seq order.
			return (await db()).getAll(
				'fragments',
				IDBKeyRange.bound([conversationId, -Infinity], [conversationId, Infinity])
			);
		},
		async clearAll() {
			const tx = (await db()).transaction(['kv', 'conversations', 'fragments'], 'readwrite');
			await Promise.all([
				tx.objectStore('kv').clear(),
				tx.objectStore('conversations').clear(),
				tx.objectStore('fragments').clear(),
				tx.done
			]);
		}
	};
}
