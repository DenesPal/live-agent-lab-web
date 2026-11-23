import { describe, expect, it } from 'vitest';
import { ModelsState } from './models.svelte.ts';

const OK = JSON.stringify({ data: [{ id: 'gpt-live-1.1' }, { id: 'gpt-6-luna' }] });

function fakeFetch(...bodies: { status: number; body: string }[]) {
	const urls: string[] = [];
	const pending: ((r: Response) => void)[] = [];
	let manual = false;
	const fetch = (url: string) => {
		urls.push(url);
		if (manual) return new Promise<Response>((resolve) => pending.push(resolve));
		const next = bodies.shift() ?? { status: 200, body: OK };
		return Promise.resolve(new Response(next.body, { status: next.status }));
	};
	return {
		urls,
		fetch,
		hold: () => (manual = true),
		release: (i: number, body = OK) => pending[i](new Response(body, { status: 200 }))
	};
}

const saved = { openaiKey: 'key-1', apiBase: 'https://api.openai.com/' };

describe('ModelsState', () => {
	it('loads the list once per key and base, and again when forced', async () => {
		const f = fakeFetch();
		const models = new ModelsState(f.fetch);
		await models.load(saved);
		expect(models.status).toBe('ready');
		expect(models.ids).toEqual(['gpt-6-luna', 'gpt-live-1.1']);
		expect(models.source).toBe('https://api.openai.com');
		expect(f.urls).toEqual(['https://api.openai.com/v1/models']);

		await models.load(saved);
		expect(f.urls).toHaveLength(1);
		const refresh = models.load(saved, true);
		expect(models.ids).toEqual(['gpt-6-luna', 'gpt-live-1.1']); // same key: kept while refreshing
		await refresh;
		expect(f.urls).toHaveLength(2);
		await models.load({ ...saved, openaiKey: 'key-2' });
		expect(f.urls).toHaveLength(3);
	});

	it('stays idle without a key and never sends the key to an unchecked base', async () => {
		const f = fakeFetch();
		const models = new ModelsState(f.fetch);
		await models.load({ openaiKey: ' ', apiBase: 'https://api.openai.com' });
		expect(models.status).toBe('idle');
		await models.load({ openaiKey: 'k', apiBase: 'http://evil.example' });
		expect(models.status).toBe('error');
		expect(models.error).toMatch(/must use https/);
		expect(f.urls).toEqual([]);
	});

	it('reports failures, clears the list, and retries on the next load', async () => {
		const f = fakeFetch({ status: 401, body: '{"error":{"message":"bad key"}}' });
		const models = new ModelsState(f.fetch);
		await models.load(saved);
		expect(models.status).toBe('error');
		expect(models.error).toBe('HTTP 401: bad key');
		expect(models.ids).toEqual([]);
		await models.load(saved);
		expect(models.status).toBe('ready');
	});

	it('keeps only the newest request when the key changes mid-flight', async () => {
		const f = fakeFetch();
		f.hold();
		const models = new ModelsState(f.fetch);
		const first = models.load(saved);
		const second = models.load({ ...saved, openaiKey: 'key-2' });
		expect(models.status).toBe('loading');
		expect(models.ids).toEqual([]);
		f.release(1, JSON.stringify({ data: [{ id: 'new' }] }));
		await second;
		f.release(0, JSON.stringify({ data: [{ id: 'stale' }] }));
		await first;
		expect(models.ids).toEqual(['new']);

		models.forget();
		expect(models.status).toBe('idle');
		expect(models.ids).toEqual([]);
	});

	it('returns the request in flight for the same key, and forget() drops a late reply', async () => {
		const f = fakeFetch();
		f.hold();
		const models = new ModelsState(f.fetch);
		const first = models.load(saved);
		let joined = false;
		const again = models.load(saved).then(() => (joined = true));
		await Promise.resolve();
		expect(joined).toBe(false);
		expect(f.urls).toHaveLength(1);
		f.release(0);
		await Promise.all([first, again]);
		expect(models.status).toBe('ready');

		const late = models.load(saved, true);
		models.forget();
		f.release(1, JSON.stringify({ data: [{ id: 'late' }] }));
		await late;
		expect(models.status).toBe('idle');
		expect(models.ids).toEqual([]);
	});

	it("drops the previous key's list while another key or base loads", async () => {
		const f = fakeFetch();
		const models = new ModelsState(f.fetch);
		await models.load(saved);
		expect(models.ids).toHaveLength(2);
		f.hold();
		const other = models.load({ ...saved, openaiKey: 'key-2' });
		expect(models.ids).toEqual([]);
		expect(models.source).toBe('');
		f.release(0, JSON.stringify({ data: [{ id: 'b' }] }));
		await other;
		expect(models.ids).toEqual(['b']);

		const moved = models.load({ openaiKey: 'key-2', apiBase: 'https://proxy.example' });
		expect(models.ids).toEqual([]);
		expect(models.source).toBe('');
		f.release(1, JSON.stringify({ data: [{ id: 'c' }] }));
		await moved;
		expect(models.source).toBe('https://proxy.example');
	});
});
