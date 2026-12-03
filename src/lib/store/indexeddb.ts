// IndexedDB Store, via `idb`. Versioned schema; add a case to `upgrade` for
// every new version and never edit an old one.
import {
	openDB,
	type DBSchema,
	type IDBPDatabase,
	type IDBPTransaction,
	type StoreNames
} from 'idb';
import {
	byDrafted,
	byNewest,
	byShown,
	byStart,
	StoreError,
	toPlain,
	withDefaults,
	withUiDefaults,
	DEFAULT_PROJECT_ID,
	defaultProject,
	emptyMemory,
	addToTotals,
	emptyUsageTotals,
	withTotalDefaults,
	type Conversation,
	type IssueCard,
	type IssueDraft,
	type Memory,
	type Project,
	type Settings,
	type Store,
	type ToolCall,
	type TranscriptFragment,
	type UiPrefs,
	type UsageTotals
} from './types';
import { DEFAULT_PROJECT_INSTRUCTIONS } from '#lib/prompts/default-instructions.ts';

export const DB_NAME = 'live-agent-lab-web';
export const DB_VERSION = 8;

const SETTINGS_KEY = 'settings';
const UI_KEY = 'ui';
const TOTALS_KEY = 'global';

interface Schema extends DBSchema {
	kv: { key: string; value: Partial<Settings> | Partial<UiPrefs> };
	projects: { key: string; value: Project };
	memory: { key: string; value: Memory };
	conversations: {
		key: string;
		value: Conversation;
		indexes: { startedAt: number; projectId: string };
	};
	fragments: {
		key: [string, number];
		value: TranscriptFragment;
	};
	toolCalls: {
		key: [string, string];
		value: ToolCall;
	};
	drafts: {
		key: [string, string];
		value: IssueDraft;
	};
	issueCards: {
		key: [string, string];
		value: IssueCard;
	};
	usageTotals: { key: string; value: UsageTotals };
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
			upgrade(db, oldVersion, _newVersion, tx) {
				if (oldVersion < 1) {
					db.createObjectStore('kv');
					const conversations = db.createObjectStore('conversations', { keyPath: 'id' });
					conversations.createIndex('startedAt', 'startedAt');
					// Key [conversationId, seq]: a key range lists one conversation in seq order.
					db.createObjectStore('fragments', { keyPath: ['conversationId', 'seq'] });
				}
				if (oldVersion < 2) {
					// Projects (#11). M1 conversations move into the default project.
					db.createObjectStore('projects', { keyPath: 'id' });
					tx.objectStore('conversations').createIndex('projectId', 'projectId');
					// Request errors abort the upgrade anyway; this keeps them from being unhandled.
					migrateToProjects(tx).catch(() => tx.abort());
				}
				if (oldVersion < 3) {
					// Memory documents (#12), keyed by scope: 'global' or a project id.
					db.createObjectStore('memory', { keyPath: 'scope' });
				}
				if (oldVersion < 4) {
					// Tool calls (#14), keyed [conversationId, callId].
					db.createObjectStore('toolCalls', { keyPath: ['conversationId', 'callId'] });
				}
				if (oldVersion < 5) {
					// Issue drafts (#17), keyed [conversationId, id].
					db.createObjectStore('drafts', { keyPath: ['conversationId', 'id'] });
				}
				if (oldVersion < 6) {
					// Issue cards (#81), keyed [conversationId, id].
					db.createObjectStore('issueCards', { keyPath: ['conversationId', 'id'] });
				}
				if (oldVersion < 7) {
					// Global usage totals (#124): one record, key 'global'.
					db.createObjectStore('usageTotals');
				}
				if (oldVersion < 8) {
					// The assistant persona moved from the built-in prompts into project instructions (#132).
					migrateEmptyInstructions(tx).catch(() => tx.abort());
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

/** v2: adds the default project and moves project-less (M1) conversations into it. */
async function migrateToProjects(
	tx: IDBPTransaction<Schema, ArrayLike<StoreNames<Schema>>, 'versionchange'>
): Promise<void> {
	await tx.objectStore('projects').put(defaultProject(Date.now()));
	let cursor = await tx.objectStore('conversations').openCursor();
	while (cursor) {
		if (!cursor.value.projectId) {
			await cursor.update({ ...cursor.value, projectId: DEFAULT_PROJECT_ID });
		}
		cursor = await cursor.continue();
	}
}

/** v8: projects without instructions get the default ones, as the built-in persona used to apply to all. */
async function migrateEmptyInstructions(
	tx: IDBPTransaction<Schema, ArrayLike<StoreNames<Schema>>, 'versionchange'>
): Promise<void> {
	let cursor = await tx.objectStore('projects').openCursor();
	while (cursor) {
		if (!cursor.value.instructions?.trim()) {
			await cursor.update({ ...cursor.value, instructions: DEFAULT_PROJECT_INSTRUCTIONS });
		}
		cursor = await cursor.continue();
	}
}

/** All rows of one conversation keyed [conversationId, string id]: strings sort before any array. */
function callRange(conversationId: string): IDBKeyRange {
	return IDBKeyRange.bound([conversationId, ''], [conversationId, []]);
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
			return withDefaults(
				(await (await db()).get('kv', SETTINGS_KEY)) as Partial<Settings> | undefined
			);
		},
		async saveSettings(s) {
			await (await db()).put('kv', toPlain(s), SETTINGS_KEY);
		},
		async getUiPrefs() {
			return withUiDefaults((await (await db()).get('kv', UI_KEY)) as Partial<UiPrefs> | undefined);
		},
		async saveUiPrefs(prefs) {
			await (await db()).put('kv', toPlain(prefs), UI_KEY);
		},
		async listProjects() {
			const d = await db();
			const all = await d.getAll('projects');
			if (all.length === 0) {
				const p = defaultProject(Date.now());
				await d.put('projects', p);
				return [p];
			}
			return all.sort((a, b) => a.createdAt - b.createdAt);
		},
		async getProject(id) {
			return (await db()).get('projects', id);
		},
		async saveProject(p) {
			await (await db()).put('projects', toPlain(p));
		},
		async deleteProject(id) {
			const tx = (await db()).transaction(
				['projects', 'conversations', 'fragments', 'toolCalls', 'drafts', 'issueCards', 'memory'],
				'readwrite'
			);
			const ids = await tx.objectStore('conversations').index('projectId').getAllKeys(id);
			await Promise.all([
				tx.objectStore('projects').delete(id),
				tx.objectStore('memory').delete(id),
				...ids.flatMap((cid) => [
					tx.objectStore('conversations').delete(cid),
					tx.objectStore('fragments').delete(fragmentRange(cid)),
					tx.objectStore('toolCalls').delete(callRange(cid)),
					tx.objectStore('drafts').delete(callRange(cid)),
					tx.objectStore('issueCards').delete(callRange(cid))
				]),
				tx.done
			]);
		},
		async listConversations(projectId) {
			const d = await db();
			const all =
				projectId === undefined
					? await d.getAll('conversations')
					: await d.getAllFromIndex('conversations', 'projectId', projectId);
			return all.sort(byNewest);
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
			const tx = (await db()).transaction(
				['conversations', 'fragments', 'toolCalls', 'drafts', 'issueCards'],
				'readwrite'
			);
			await Promise.all([
				tx.objectStore('conversations').delete(id),
				tx.objectStore('fragments').delete(fragmentRange(id)),
				tx.objectStore('toolCalls').delete(callRange(id)),
				tx.objectStore('drafts').delete(callRange(id)),
				tx.objectStore('issueCards').delete(callRange(id)),
				tx.done
			]);
		},
		async saveFragment(f) {
			await (await db()).put('fragments', toPlain(f));
		},
		async listFragments(conversationId) {
			return (await db()).getAll('fragments', fragmentRange(conversationId));
		},
		async saveToolCall(call) {
			await (await db()).put('toolCalls', toPlain(call));
		},
		async listToolCalls(conversationId) {
			const calls = await (await db()).getAll('toolCalls', callRange(conversationId));
			return calls.sort(byStart);
		},
		async saveDraft(draft) {
			await (await db()).put('drafts', toPlain(draft));
		},
		async listDrafts(conversationId) {
			const drafts = await (await db()).getAll('drafts', callRange(conversationId));
			return drafts.sort(byDrafted);
		},
		async saveIssueCard(card) {
			await (await db()).put('issueCards', toPlain(card));
		},
		async listIssueCards(conversationId) {
			const cards = await (await db()).getAll('issueCards', callRange(conversationId));
			return cards.sort(byShown);
		},
		async getMemory(scope) {
			return (await (await db()).get('memory', scope)) ?? emptyMemory(scope);
		},
		async saveMemory(m) {
			await (await db()).put('memory', toPlain(m));
		},
		async updateMemory(scope, update, now) {
			const tx = (await db()).transaction('memory', 'readwrite');
			const current = (await tx.store.get(scope)) ?? emptyMemory(scope);
			const next: Memory = { scope, body: update(current.body), updatedAt: now };
			await tx.store.put(toPlain(next));
			await tx.done;
			return next;
		},
		async getUsageTotals() {
			const stored = await (await db()).get('usageTotals', TOTALS_KEY);
			return withTotalDefaults(stored);
		},
		async addUsageTotals(delta, now, conversationId) {
			const tx = (await db()).transaction(['usageTotals', 'conversations'], 'readwrite');
			const conversation =
				conversationId === undefined
					? undefined
					: await tx.objectStore('conversations').get(conversationId);
			const current = withTotalDefaults(await tx.objectStore('usageTotals').get(TOTALS_KEY));
			if (conversation?.usageCounted) {
				await tx.done;
				return current;
			}
			const next = addToTotals(current, delta, now);
			await Promise.all([
				tx.objectStore('usageTotals').put(toPlain(next), TOTALS_KEY),
				conversation
					? tx.objectStore('conversations').put({ ...conversation, usageCounted: true })
					: undefined,
				tx.done
			]);
			return next;
		},
		async resetUsageTotals(now) {
			const next = emptyUsageTotals(now);
			await (await db()).put('usageTotals', next, TOTALS_KEY);
			return next;
		},
		async clearAll() {
			const d = await db();
			const names = [...d.objectStoreNames];
			const tx = d.transaction(names, 'readwrite');
			await Promise.all([...names.map((n) => tx.objectStore(n).clear()), tx.done]);
		}
	};
}
