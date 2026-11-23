// The models available to the configured key, for the model dropdowns.
// Kept in memory only: a reload or another key fetches the list again.
import { untrack } from 'svelte';
import { fetchModelIds, type FetchModelsDeps } from '#lib/models.ts';
import { apiBaseProblem } from '#lib/settings.ts';
import type { Settings } from '#lib/store/index.ts';
import { errorText } from './settings.svelte.ts';

export type ModelsStatus = 'idle' | 'loading' | 'ready' | 'error';

type Fetch = FetchModelsDeps['fetch'];

export class ModelsState {
	ids = $state.raw<string[]>([]);
	status = $state<ModelsStatus>('idle');
	error = $state('');
	/** The API base the list came from (never the key), for the status line. */
	source = $state('');

	/** Which key and base the current list (or request) belongs to. Never shown or logged. */
	#for = '';
	#request = 0;
	#abort: AbortController | undefined;
	#inflight: Promise<void> = Promise.resolve();
	#fetch: Fetch;

	constructor(fetchFn: Fetch = (input, init) => fetch(input, init)) {
		this.#fetch = fetchFn;
	}

	/**
	 * Loads the list for `s.openaiKey` at `s.apiBase`. Reuses the list (or the
	 * request in flight) for the same key and base unless `force`. Never throws:
	 * failures set `status` to 'error' and `error`, and the dropdowns fall back
	 * to typing the model id. Untracked, so an `$effect` calling it depends only
	 * on the settings it passes in.
	 */
	load(s: Pick<Settings, 'openaiKey' | 'apiBase'>, force = false): Promise<void> {
		const key = s.openaiKey;
		const base = s.apiBase;
		return untrack(() => this.#load(key, base, force));
	}

	#load(key: string, base: string, force: boolean): Promise<void> {
		const openaiKey = key.trim();
		const apiBase = base.trim().replace(/\/+$/, '');
		if (!openaiKey) return Promise.resolve(this.#reset(''));
		const problem = apiBaseProblem(apiBase);
		// The key would be sent there: never call an unchecked base.
		if (problem) return Promise.resolve(this.#reset(problem));

		const target = `${apiBase}\n${openaiKey}`;
		if (!force && target === this.#for && this.status !== 'error') return this.#inflight;

		this.#abort?.abort();
		const abort = new AbortController();
		this.#abort = abort;
		const request = ++this.#request;
		// Another key's models must not be offered (and saved) for this one while it loads.
		if (target !== this.#for) {
			this.ids = [];
			this.source = '';
		}
		this.#for = target;
		this.status = 'loading';
		this.error = '';
		this.#inflight = this.#fetchList(request, apiBase, openaiKey, abort.signal);
		return this.#inflight;
	}

	async #fetchList(
		request: number,
		apiBase: string,
		openaiKey: string,
		signal: AbortSignal
	): Promise<void> {
		try {
			const ids = await fetchModelIds({
				fetch: this.#fetch,
				apiBase,
				apiKey: openaiKey,
				signal
			});
			if (request !== this.#request) return;
			this.ids = ids;
			this.source = apiBase;
			this.status = 'ready';
		} catch (e) {
			if (request !== this.#request) return;
			this.ids = [];
			this.source = '';
			this.status = 'error';
			this.error = errorText(e);
		}
	}

	/** Drops the list, e.g. after Clear all data. */
	forget(): void {
		this.#reset('');
	}

	#reset(error: string): void {
		this.#abort?.abort();
		this.#abort = undefined;
		this.#request++;
		this.#inflight = Promise.resolve();
		this.#for = '';
		this.ids = [];
		this.source = '';
		this.status = error ? 'error' : 'idle';
		this.error = error;
	}
}

export const models = new ModelsState();
