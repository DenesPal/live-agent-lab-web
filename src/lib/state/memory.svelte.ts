// Memory documents, shared by the memory view, tools and the stop hook, so
// every change shows up live.
import { appendNote, memoryWith } from '#lib/memory.ts';
import { emptyMemory, getStore, type Memory, type MemoryScope } from '#lib/store/index.ts';

class MemoryState {
	docs = $state.raw<Record<MemoryScope, Memory>>({});

	get(scope: MemoryScope): Memory {
		return this.docs[scope] ?? emptyMemory(scope);
	}

	async load(scope: MemoryScope): Promise<Memory> {
		const m = await getStore().getMemory(scope);
		this.docs = { ...this.docs, [scope]: m };
		return m;
	}

	async save(scope: MemoryScope, body: string): Promise<Memory> {
		const m = memoryWith(scope, body, Date.now());
		await getStore().saveMemory(m);
		this.docs = { ...this.docs, [scope]: m };
		return m;
	}

	/** Appends one note (the save_memory tool). Reads the stored copy first. */
	async append(scope: MemoryScope, note: string): Promise<Memory> {
		const current = await this.load(scope);
		return this.save(scope, appendNote(current.body, note));
	}

	/** After Clear all data or deleting a project. */
	forget(scope?: MemoryScope): void {
		if (scope === undefined) {
			this.docs = {};
			return;
		}
		const { [scope]: _removed, ...rest } = this.docs;
		void _removed;
		this.docs = rest;
	}
}

export const memory = new MemoryState();
