import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryStore } from '#lib/store/memory.ts';
import { defaultProject, type Project, type Store } from '#lib/store/index.ts';
import { needsSummary, summariseRepaired, type CatchUpDeps } from './catch-up';
import { withSummaryLock } from './locks';
import { repairUnfinished } from './repair';
import { runStopHook, StopHookError, type StopHookResult } from './stop-hook';

const project: Project = { ...defaultProject(), id: 'p1', name: 'Beta' };
const result: StopHookResult = {
	summary: 'Recap.',
	title: 'Recap',
	projectMemoryChanged: false,
	globalMemoryChanged: false
};

async function seeded() {
	const store = createMemoryStore();
	await store.saveProject(project);
	const add = async (id: string, startedAt: number, extra: object = {}) => {
		await store.saveConversation({
			id,
			projectId: 'p1',
			startedAt,
			endedAt: startedAt + 5,
			summaryPending: true,
			...extra
		});
		await store.saveFragment({
			conversationId: id,
			seq: 0,
			speaker: 'user',
			startMs: 0,
			endMs: 5,
			text: `Talk ${id}`
		});
	};
	await add('old', 100);
	await add('new', 300);
	await add('mid', 200);
	await add('summarised', 400, { summary: 'Already done.', summaryPending: undefined });
	await add('stopped', 500, { summaryPending: undefined });
	return store;
}

function deps(store: Store, overrides: Partial<CatchUpDeps> = {}) {
	const order: string[] = [];
	const d: CatchUpDeps = {
		store,
		summarise: async (id) => {
			order.push(id);
			await store.updateConversation(id, { summary: `Summary of ${id}` });
			return result;
		},
		exclusive: async (_id, fn) => {
			await fn();
			return true;
		},
		...overrides
	};
	return { deps: d, order };
}

describe('needsSummary', () => {
	it('follows the mark alone', () => {
		const base = { id: 'c', projectId: 'p', startedAt: 0 };
		expect(needsSummary({ ...base, summaryPending: true })).toBe(true);
		// A summary saved before a failed memory update: the update is still owed.
		expect(needsSummary({ ...base, summaryPending: true, summary: 'Done.' })).toBe(true);
		expect(needsSummary({ ...base, summary: 'Done.' })).toBe(false);
		expect(needsSummary(base)).toBe(false);
	});
});

describe('summariseRepaired', () => {
	it('summarises marked conversations oldest first, one at a time, and clears the mark', async () => {
		const store = await seeded();
		let running = 0;
		let overlapped = false;
		const { deps: d, order } = deps(store);
		const inner = d.summarise;
		d.summarise = async (id, p) => {
			if (running++ > 0) overlapped = true;
			await new Promise((r) => setTimeout(r, 1));
			try {
				return await inner(id, p);
			} finally {
				running--;
			}
		};
		expect(await summariseRepaired(d)).toBe(3);
		expect(order).toEqual(['old', 'mid', 'new']);
		expect(overlapped).toBe(false);
		for (const id of ['new', 'mid', 'old']) {
			expect(await store.getConversation(id)).toMatchObject({ summary: `Summary of ${id}` });
			expect((await store.getConversation(id))?.summaryPending).toBeUndefined();
		}
		// A second pass (another start, another tab) runs nothing again.
		expect(await summariseRepaired(d)).toBe(0);
		expect(order).toHaveLength(3);
	});

	it('reports progress, and clears the mark after an error about the conversation', async () => {
		const store = await seeded();
		const events: [string, string][] = [];
		const { deps: d } = deps(store, {
			summarise: (id) =>
				id === 'mid'
					? Promise.reject(new StopHookError('The model refused to summarise.'))
					: Promise.resolve(result),
			onProgress: (id, p) =>
				events.push([id, p.status === 'error' ? `error: ${p.message}` : p.status])
		});
		await summariseRepaired(d);
		expect(events).toEqual([
			['old', 'running'],
			['old', 'done'],
			['mid', 'running'],
			['mid', 'error: The model refused to summarise.'],
			['new', 'running'],
			['new', 'done']
		]);
		expect((await store.getConversation('mid'))?.summaryPending).toBeUndefined();
	});

	it('keeps every mark and stops on a failure that would fail them all', async () => {
		for (const failure of [
			new StopHookError('HTTP 401: invalid key', { retryable: true }),
			new Error('IndexedDB went away')
		]) {
			const store = await seeded();
			const events: string[] = [];
			let stops = 0;
			const { deps: d, order } = deps(store, {
				onStopped: () => stops++,
				summarise: (id) => {
					order.push(id);
					return Promise.reject(failure);
				},
				onProgress: (id, p) => {
					if (p.status === 'error') events.push(`${id}: ${p.message} (retry: ${p.retry})`);
				}
			});
			await summariseRepaired(d);
			expect(order).toEqual(['old']);
			expect(stops).toBe(1);
			expect(events).toEqual([`old: ${failure.message} (retry: true)`]);
			for (const id of ['new', 'mid', 'old']) {
				expect((await store.getConversation(id))?.summaryPending).toBe(true);
			}
		}
	});

	it('ends the status with an error when the mark cannot be cleared', async () => {
		const store = await seeded();
		const update = store.updateConversation.bind(store);
		store.updateConversation = (id, patch) =>
			'summaryPending' in patch
				? Promise.reject(new Error('QuotaExceededError'))
				: update(id, patch);
		const events: string[] = [];
		let stops = 0;
		const { deps: d, order } = deps(store, {
			onStopped: () => stops++,
			onProgress: (id, p) =>
				events.push(
					`${id}: ${p.status === 'error' ? `${p.message} (retry: ${p.retry})` : p.status}`
				)
		});
		await summariseRepaired(d);
		expect(order).toEqual(['old']);
		expect(events).toEqual([
			'old: running',
			'old: The summary was saved, but marking it finished failed: QuotaExceededError (retry: true)'
		]);
		expect(stops).toBe(1);
		expect((await store.getConversation('old'))?.summaryPending).toBe(true);
	});

	it('reports nothing when storage fails before a conversation runs', async () => {
		const store = await seeded();
		store.getProject = () => Promise.reject(new Error('IndexedDB went away'));
		const events: string[] = [];
		const { deps: d, order } = deps(store, { onProgress: (id) => events.push(id) });
		await expect(summariseRepaired(d)).rejects.toThrow('IndexedDB went away');
		expect(order).toEqual([]);
		expect(events).toEqual([]);
	});

	it('keeps the mark when cancelled, and stops the queue', async () => {
		const store = await seeded();
		const abort = new AbortController();
		const { deps: d, order } = deps(store, {
			signal: abort.signal,
			summarise: (id) => {
				order.push(id);
				abort.abort();
				return Promise.reject(new Error('aborted'));
			}
		});
		await summariseRepaired(d);
		expect(order).toEqual(['old']);
		for (const id of ['new', 'mid', 'old']) {
			expect((await store.getConversation(id))?.summaryPending).toBe(true);
		}
	});

	it('skips a conversation another tab is summarising, and keeps its mark', async () => {
		const store = await seeded();
		const { deps: d, order } = deps(store);
		d.exclusive = async (id, fn) => {
			if (id === 'mid') return false;
			await fn();
			return true;
		};
		expect(await summariseRepaired(d)).toBe(2);
		expect(order).toEqual(['old', 'new']);
		expect((await store.getConversation('mid'))?.summaryPending).toBe(true);
	});

	it('re-reads the conversation inside the lock: summarised or deleted meanwhile is skipped', async () => {
		const store = await seeded();
		const { deps: d, order } = deps(store);
		d.exclusive = async (id, fn) => {
			if (id === 'old') {
				await store.updateConversation(id, { summary: 'Other tab.', summaryPending: undefined });
			}
			if (id === 'mid') await store.deleteConversation(id);
			await fn();
			return true;
		};
		expect(await summariseRepaired(d)).toBe(1);
		expect(order).toEqual(['new']);
		expect(await store.getConversation('old')).toMatchObject({ summary: 'Other tab.' });
	});

	it('skips a conversation whose project is gone', async () => {
		const store = await seeded();
		await store.saveConversation({
			id: 'orphan',
			projectId: 'gone',
			startedAt: 900,
			endedAt: 901,
			summaryPending: true
		});
		const { deps: d, order } = deps(store);
		await summariseRepaired(d);
		expect(order).not.toContain('orphan');
	});

	it('after a reload mid-conversation: repair, then a summary and memory update, once', async () => {
		const store = createMemoryStore();
		await store.saveProject(project);
		await store.saveMemory({ scope: 'p1', body: '- uses SvelteKit\n', updatedAt: 1 });
		await store.saveConversation({ id: 'cut', projectId: 'p1', startedAt: 100 });
		await store.saveFragment({
			conversationId: 'cut',
			seq: 0,
			speaker: 'user',
			startMs: 0,
			endMs: 5,
			text: 'We launch on Friday.'
		});
		await repairUnfinished(store, 1_000);
		let calls = 0;
		const fetchFn = () => {
			calls++;
			const text = JSON.stringify({
				summary: 'Launch on Friday.',
				title: 'Launch day',
				project_memory: '- uses SvelteKit\n- launches on Friday\n',
				global_memory_changed: false,
				global_memory: ''
			});
			return Promise.resolve(
				new Response(
					JSON.stringify({
						output: [{ type: 'message', content: [{ type: 'output_text', text }] }]
					})
				)
			);
		};
		const d: CatchUpDeps = {
			store,
			exclusive: withSummaryLock,
			summarise: (id, p) =>
				runStopHook(
					{
						store,
						fetch: fetchFn,
						apiBase: 'https://api.test',
						apiKey: 'k',
						model: 'summary-model',
						updateMemory: (scope, update) => store.updateMemory(scope, update, 2)
					},
					id,
					p
				)
		};
		expect(await summariseRepaired(d)).toBe(1);
		expect(await store.getConversation('cut')).toMatchObject({
			summary: 'Launch on Friday.',
			title: 'Launch day'
		});
		expect((await store.getMemory('p1')).body).toContain('- launches on Friday');
		expect(await summariseRepaired(d)).toBe(0);
		expect(calls).toBe(1);
	});
});

describe('withSummaryLock', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('runs the function when Web Locks are missing', async () => {
		vi.stubGlobal('navigator', {});
		const fn = vi.fn(async () => {});
		expect(await withSummaryLock('c', fn)).toBe(true);
		expect(fn).toHaveBeenCalledOnce();
	});

	it('skips the function while another holder has the lock', async () => {
		const held = new Set<string>();
		vi.stubGlobal('navigator', {
			locks: {
				request: async (
					name: string,
					_options: { ifAvailable: boolean },
					cb: (lock: { name: string } | null) => Promise<unknown>
				) => {
					if (held.has(name)) return cb(null);
					held.add(name);
					try {
						return await cb({ name });
					} finally {
						held.delete(name);
					}
				}
			}
		});
		const inner = vi.fn(async () => {});
		let skipped: boolean | undefined;
		const outer = await withSummaryLock('c', async () => {
			skipped = !(await withSummaryLock('c', inner));
		});
		expect(outer).toBe(true);
		expect(skipped).toBe(true);
		expect(inner).not.toHaveBeenCalled();
	});
});
