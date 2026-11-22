// The app's Store. Components import `getStore()` from here and nothing else.
import { createIndexedDbStore } from './indexeddb';
import { createMemoryStore } from './memory';
import type { Store } from './types';

export * from './types';

let store: Store | undefined;

/** IndexedDB in the browser; in-memory where IndexedDB doesn't exist. */
export function getStore(): Store {
	store ??= typeof indexedDB === 'undefined' ? createMemoryStore() : createIndexedDbStore();
	return store;
}

/** Tests only: replace the app's store. */
export function setStoreForTesting(s: Store | undefined): void {
	store = s;
}
