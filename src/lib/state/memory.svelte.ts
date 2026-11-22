// Memory documents, shared by the memory view, tools and the stop hook, so
// every change shows up live.
import { appendNote, memoryWith } from '#lib/memory.ts';
import { emptyMemory, getStore, type Memory, type MemoryScope } from '#lib/store/index.ts';

class MemoryState {
	docs = $state.raw<Record<MemoryScope, Memory>>({});
	/** Scopes read from the store at least once (editors wait for this). */
	loaded = $state.raw<Record<MemoryScope, true>>({});

	get(scope: MemoryScope): Memory {
		return this.docs[scope] ?? emptyMemory(scope);
	}

	isLoaded(scope: MemoryScope): boolean {
		return this.loaded[scope] === true;
	}

	async load(scope: MemoryScope): Promise<Memory> {
		const m = await getStore().getMemory(scope);
		this.loaded = { ...this.loaded, [scope]: true };
		return this.put(m);
	}

	async save(scope: MemoryScope, body: string): Promise<Memory> {
		const m = memoryWith(scope, body, Date.now());
		await getStore().saveMemory(m);
		return this.put(m);
	}

	/** Appends one note (the save_memory tool), atomically in the store. */
	async append(scope: MemoryScope, note: string): Promise<Memory> {
		const m = await getStore().updateMemory(scope, (body) => appendNote(body, note), Date.now());
		return this.put(m);
	}

	/** Replaces a document atomically from its current body (the stop hook). */
	async update(scope: MemoryScope, fn: (current: string) => string): Promise<Memory> {
		const m = await getStore().updateMemory(scope, fn, Date.now());
		return this.put(m);
	}

	/** After Clear all data or deleting a project. */
	forget(scope?: MemoryScope): void {
		if (scope === undefined) {
			this.docs = {};
			this.loaded = {};
			return;
		}
		const { [scope]: _doc, ...docs } = this.docs;
		const { [scope]: _loaded, ...loaded } = this.loaded;
		void _doc;
		void _loaded;
		this.docs = docs;
		this.loaded = loaded;
	}

	/** Keeps the newest copy: a slow load must not overwrite a newer write. */
	private put(m: Memory): Memory {
		const cached = this.docs[m.scope];
		if (cached && cached.updatedAt > m.updatedAt) return cached;
		this.docs = { ...this.docs, [m.scope]: m };
		return m;
	}
}

export const memory = new MemoryState();
