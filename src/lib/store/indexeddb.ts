// IndexedDB Store, via `idb`. Versioned schema; add a case to `upgrade` for
// every new version and never edit an old one.
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import {
	byNewest,
	StoreError,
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
	};
}

export type Db = IDBPDatabase<Schema>;

export interface OpenHooks {
	/** This connection is blocking a newer version opened elsewhere; it was closed. */
	onBlocking?(): void;
	/** The browser closed the connection unexpectedly. */
	onTerminated?(): void;
}

export function openStoreDb(name = DB_NAME, hooks: OpenHooks = {}): Promise<Db> {
	return new Promise<Db>((resolve, reject) => {
		openDB<Schema>(name, DB_VERSION, {
			upgrade(db, oldVersion) {
				if (oldVersion < 1) {
					db.createObjectStore('kv');
					const conversations = db.createObjectStore('conversations', { keyPath: 'id' });
					conversations.createIndex('startedAt', 'startedAt');
					// Key [conversationId, seq]: a key range lists one conversation in seq order.
					db.createObjectStore('fragments', { keyPath: ['conversationId', 'seq'] });
				}
			},
			blocked() {
				// Another tab holds an older version open and didn't close it.
				reject(
					new StoreError(
						'The app is open in another tab with an older version. Close the other tabs and reload.'
					)
				);
			},
			blocking() {
				hooks.onBlocking?.();
			},
			terminated() {
				hooks.onTerminated?.();
			}
		}).then(resolve, reject);
	});
}

/** All fragments of one conversation, in seq order. */
function fragmentRange(conversationId: string): IDBKeyRange {
	return IDBKeyRange.bound([conversationId, -Infinity], [conversationId, Infinity]);
}

export interface IndexedDbStore extends Store {
	/** Closes the connection; the next call reopens it. */
	close(): void;
}

export function createIndexedDbStore(name = DB_NAME): IndexedDbStore {
	let dbPromise: Promise<Db> | undefined;

	function reset() {
		const pending = dbPromise;
		dbPromise = undefined;
		void pending?.then((d) => d.close()).catch(() => {});
	}

	function db(): Promise<Db> {
		dbPromise ??= openStoreDb(name, {
			// A newer version (another tab after an update) needs us out of the way.
			onBlocking: reset,
			onTerminated: () => {
				dbPromise = undefined;
			}
		}).catch((e: unknown) => {
			dbPromise = undefined; // allow a retry
			throw e;
		});
		return dbPromise;
	}

	return {
		close: reset,
		async getSettings() {
			return withDefaults(await (await db()).get('kv', SETTINGS_KEY));
		},
		async saveSettings(s) {
			await (await db()).put('kv', toPlain(s), SETTINGS_KEY);
		},
		async listConversations() {
			return (await (await db()).getAll('conversations')).sort(byNewest);
		},
		async getConversation(id) {
			return (await db()).get('conversations', id);
		},
		async saveConversation(c) {
			await (await db()).put('conversations', toPlain(c));
		},
		async updateConversation(id, patch) {
			// get + put in one transaction, so concurrent patches don't lose fields.
			const tx = (await db()).transaction('conversations', 'readwrite');
			const current = await tx.store.get(id);
			if (!current) {
				tx.abort();
				await tx.done.catch(() => {});
				return undefined;
			}
			const next = toPlain({ ...current, ...patch, id });
			await tx.store.put(next);
			await tx.done;
			return next;
		},
		async deleteConversation(id) {
			const tx = (await db()).transaction(['conversations', 'fragments'], 'readwrite');
			await Promise.all([
				tx.objectStore('conversations').delete(id),
				tx.objectStore('fragments').delete(fragmentRange(id)),
				tx.done
			]);
		},
		async saveFragment(f) {
			await (await db()).put('fragments', toPlain(f));
		},
		async listFragments(conversationId) {
			return (await db()).getAll('fragments', fragmentRange(conversationId));
		},
		async clearAll() {
			const d = await db();
			const names = [...d.objectStoreNames];
			const tx = d.transaction(names, 'readwrite');
			await Promise.all([...names.map((n) => tx.objectStore(n).clear()), tx.done]);
		}
	};
}
