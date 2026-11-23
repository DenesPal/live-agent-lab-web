import { describe, expect, it } from 'vitest';
import {
	fetchModelIds,
	isTextModel,
	isVoiceModel,
	ModelsError,
	modelOptions,
	parseModelList
} from './models.ts';

// A mocked GET /v1/models reply (the sandbox can't reach api.openai.com).
// `created` is deliberately not in version order (gpt-live-1.1 is "older" than gpt-live-1):
// it shows that `created` wins over the version in the id.
const LIST = {
	object: 'list',
	data: [
		{ id: 'gpt-6-luna', object: 'model', created: 1, owned_by: 'system' },
		{ id: 'gpt-live-1.1', object: 'model', created: 2, owned_by: 'system' },
		{ id: 'text-embedding-3-small', object: 'model', created: 3, owned_by: 'system' },
		{ id: 'gpt-6.10-sol', object: 'model', created: 4, owned_by: 'system' },
		{ id: 'gpt-6.2-sol', object: 'model', created: 5, owned_by: 'system' },
		{ id: 'gpt-live-1', object: 'model', created: 6, owned_by: 'system' },
		{ id: 'gpt-realtime', object: 'model', created: 7, owned_by: 'system' },
		{ id: 'tts-1', object: 'model', created: 8, owned_by: 'system' },
		{ id: 'gpt-6-luna', object: 'model', created: 9, owned_by: 'system' },
		{ object: 'model' }
	]
};

const fakeKey = ['sk', 'proj', 'abcdefghijklmnop1234'].join('-');

function reply(status: number, body: string) {
	const calls: { url: string; init?: RequestInit }[] = [];
	const fetch = (url: string, init?: RequestInit) => {
		calls.push({ url, init });
		return Promise.resolve(new Response(body, { status }));
	};
	return { calls, fetch };
}

describe('parseModelList', () => {
	it('returns the ids newest first by `created`, without duplicates or junk', () => {
		expect(parseModelList(LIST)).toEqual([
			'gpt-6-luna', // listed twice: the later `created` counts
			'tts-1',
			'gpt-realtime',
			'gpt-live-1',
			'gpt-6.2-sol',
			'gpt-6.10-sol',
			'text-embedding-3-small',
			'gpt-live-1.1'
		]);
	});

	it('orders by the version in the id when `created` ties or is missing', () => {
		const list = {
			data: [
				{ id: 'gpt-live-1' },
				{ id: 'gpt-6.2-sol', created: 'soon' },
				{ id: 'gpt-live-1.1' },
				{ id: 'gpt-6.10-sol' },
				{ id: 'gpt-5-2025-08-07', created: 100 },
				{ id: 'gpt-5-2026-01-15', created: 100 },
				{ id: 'o9', created: 50 }
			]
		};
		expect(parseModelList(list)).toEqual([
			'gpt-5-2026-01-15',
			'gpt-5-2025-08-07',
			'o9',
			// No usable `created`: after the dated ones, by version, highest first.
			'gpt-live-1.1',
			'gpt-live-1',
			'gpt-6.10-sol',
			'gpt-6.2-sol'
		]);
	});

	it('rejects another shape', () => {
		expect(() => parseModelList({ models: [] })).toThrow(ModelsError);
		expect(() => parseModelList(null)).toThrow(ModelsError);
	});
});

describe('fetchModelIds', () => {
	it('GETs /v1/models with the key as a bearer token', async () => {
		const { calls, fetch } = reply(200, JSON.stringify(LIST));
		const ids = await fetchModelIds({ fetch, apiBase: 'https://api.openai.com', apiKey: fakeKey });
		expect(ids).toContain('gpt-live-1.1');
		expect(calls).toHaveLength(1);
		expect(calls[0].url).toBe('https://api.openai.com/v1/models');
		expect(calls[0].init?.method).toBeUndefined();
		expect(calls[0].init?.cache).toBe('no-store');
		expect(new Headers(calls[0].init?.headers).get('Authorization')).toBe(`Bearer ${fakeKey}`);
	});

	it('reports API errors with secrets redacted', async () => {
		const body = JSON.stringify({ error: { message: `Incorrect API key provided: ${fakeKey}` } });
		const { fetch } = reply(401, body);
		const error = await fetchModelIds({ fetch, apiBase: 'https://x.test', apiKey: fakeKey }).catch(
			(e: unknown) => e
		);
		expect(error).toBeInstanceOf(ModelsError);
		expect((error as Error).message).toMatch(/^HTTP 401: Incorrect API key provided/);
		expect((error as Error).message).not.toContain(fakeKey);
	});

	it('hides the exact key even when it does not look like an OpenAI key', async () => {
		const key = 'custom-provider-key-123456';
		const { fetch } = reply(401, JSON.stringify({ error: { message: `bad key ${key}` } }));
		const error = await fetchModelIds({ fetch, apiBase: 'https://x.test', apiKey: key }).catch(
			(e: unknown) => e
		);
		expect((error as Error).message).toBe('HTTP 401: bad key …3456');
	});

	it('hides a key cut by the plain-text error limit', async () => {
		const key = 'custom-provider-key-123456';
		const { fetch } = reply(500, `${'x'.repeat(290)} ${key}`);
		const error = await fetchModelIds({ fetch, apiBase: 'https://x.test', apiKey: key }).catch(
			(e: unknown) => e
		);
		expect((error as Error).message).not.toContain('custom-');
		expect((error as Error).message).toContain('…3456');
	});

	it('reports network failures and non-JSON replies', async () => {
		const fail = () => Promise.reject(new TypeError('Failed to fetch'));
		await expect(
			fetchModelIds({ fetch: fail, apiBase: 'https://x.test', apiKey: 'k' })
		).rejects.toThrow('Could not reach https://x.test: Failed to fetch');
		const { fetch } = reply(200, '<html>');
		await expect(fetchModelIds({ fetch, apiBase: 'https://x.test', apiKey: 'k' })).rejects.toThrow(
			'not JSON'
		);
	});
});

describe('fetchModelIds timeout', () => {
	it('gives up on an endpoint that never answers', async () => {
		const stall = (_url: string, init?: RequestInit) =>
			new Promise<Response>((_resolve, reject) =>
				init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
			);
		await expect(
			fetchModelIds({ fetch: stall, apiBase: 'https://x.test', apiKey: 'k', timeoutMs: 10 })
		).rejects.toThrow('https://x.test did not answer in time.');
	});
});

describe('model kinds', () => {
	it('tells voice models from text models by the id', () => {
		expect(isVoiceModel('gpt-live-1.1')).toBe(true);
		expect(isVoiceModel('gpt-realtime-mini')).toBe(true);
		expect(isVoiceModel('gpt-6-luna')).toBe(false);
		expect(isVoiceModel('delivery-model')).toBe(false);
		expect(isTextModel('gpt-6-luna')).toBe(true);
		expect(isTextModel('o9-mini')).toBe(true);
		expect(isTextModel('gpt-live-1')).toBe(false);
		expect(isTextModel('text-embedding-3-small')).toBe(false);
		expect(isTextModel('gpt-image-2')).toBe(false);
		expect(isTextModel('gpt-6-mini-tts')).toBe(false);
		expect(isTextModel('whisper-1')).toBe(false);
		expect(isTextModel('gpt-3.5-turbo-instruct')).toBe(false);
		expect(isTextModel('gpt-6-search-preview')).toBe(false);
		expect(isTextModel('computer-use-preview')).toBe(false);
		expect(isTextModel('o3-deep-research')).toBe(false);
	});
});

describe('modelOptions', () => {
	const ids = parseModelList(LIST);

	it('offers only the voice models, newest first', () => {
		const voice = modelOptions(ids, 'voice', 'gpt-live-1.1');
		expect(voice.models).toEqual(['gpt-realtime', 'gpt-live-1', 'gpt-live-1.1']);
		expect(voice.current).toBeUndefined();
	});

	it('offers only the text models, newest first', () => {
		const text = modelOptions(ids, 'text', 'gpt-6-luna');
		expect(text.models).toEqual(['gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.10-sol']);
		expect(text.current).toBeUndefined();
	});

	it('keeps a current value the key does not list', () => {
		expect(modelOptions(ids, 'text', ' gpt-7-nova ').current).toEqual({
			id: 'gpt-7-nova',
			listed: false
		});
		expect(modelOptions(ids, 'text', '').current).toBeUndefined();
	});

	it('keeps a current value of the other kind, marked as listed', () => {
		expect(modelOptions(ids, 'voice', 'gpt-6-luna').current).toEqual({
			id: 'gpt-6-luna',
			listed: true
		});
	});
});
