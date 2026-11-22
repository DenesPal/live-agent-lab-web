import { describe, expect, it } from 'vitest';
import { createMemoryStore } from '#lib/store/memory.ts';
import { defaultProject, type Project, type Store } from '#lib/store/index.ts';
import {
	mergeMemory,
	parseSummary,
	responseText,
	runStopHook,
	StopHookError,
	type SummaryOutput
} from './stop-hook';

const project: Project = { ...defaultProject(), id: 'p1', name: 'Beta' };

async function seeded() {
	const store = createMemoryStore();
	await store.saveConversation({ id: 'c1', projectId: 'p1', startedAt: 0, endedAt: 9 });
	await store.saveFragment({
		conversationId: 'c1',
		seq: 0,
		speaker: 'user',
		startMs: 0,
		endMs: 1,
		text: 'We will launch on Friday. Remember globally that I prefer short answers.'
	});
	await store.saveMemory({ scope: 'p1', body: '- uses SvelteKit\n', updatedAt: 1 });
	await store.saveMemory({ scope: 'global', body: '- lives in Budapest\n', updatedAt: 1 });
	return store;
}

function api(reply: SummaryOutput | (() => Response)) {
	const requests: { url: string; body: Record<string, unknown> }[] = [];
	const fetchFn = (input: RequestInfo | URL, init?: RequestInit) => {
		requests.push({
			url: input instanceof Request ? input.url : input.toString(),
			body: JSON.parse(init?.body as string) as Record<string, unknown>
		});
		if (typeof reply === 'function') return Promise.resolve(reply());
		return Promise.resolve(
			new Response(
				JSON.stringify({
					output: [
						{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(reply) }] }
					]
				}),
				{ status: 200 }
			)
		);
	};
	return { fetch: fetchFn, requests };
}

function deps(store: Store, fetchFn: typeof fetch) {
	return {
		store,
		fetch: fetchFn,
		apiBase: 'https://api.test',
		apiKey: 'k',
		model: 'summary-model',
		updateMemory: (scope: string, update: (current: string) => string) =>
			store.updateMemory(scope, update, 2)
	};
}

describe('runStopHook', () => {
	it('asks for structured output with transcript and memory', async () => {
		const store = await seeded();
		const a = api({
			summary: 'Launch Friday.',
			project_memory: '- uses SvelteKit\n',
			global_memory_changed: false,
			global_memory: ''
		});
		await runStopHook(deps(store, a.fetch), 'c1', project);
		const [req] = a.requests;
		expect(req.url).toBe('https://api.test/v1/responses');
		expect(req.body.model).toBe('summary-model');
		expect(req.body.text).toMatchObject({
			format: { type: 'json_schema', name: 'conversation_summary', strict: true }
		});
		const input = req.body.input as string;
		expect(input).toContain('User: We will launch on Friday.');
		expect(input).toContain('- uses SvelteKit');
		expect(input).toContain('- lives in Budapest');
	});

	it('saves the summary and applies memory updates', async () => {
		const store = await seeded();
		const a = api({
			summary: ' Launch Friday. ',
			project_memory: '- uses SvelteKit\n- launch on Friday\n',
			global_memory_changed: true,
			global_memory: '- lives in Budapest\n- prefers short answers\n'
		});
		const result = await runStopHook(deps(store, a.fetch), 'c1', project);
		expect(result).toEqual({
			summary: 'Launch Friday.',
			projectMemoryChanged: true,
			globalMemoryChanged: true
		});
		expect((await store.getConversation('c1'))?.summary).toBe('Launch Friday.');
		expect((await store.getMemory('p1')).body).toBe('- uses SvelteKit\n- launch on Friday\n');
		expect((await store.getMemory('global')).body).toContain('- prefers short answers');
	});

	it('leaves global memory alone unless it was explicitly changed', async () => {
		const store = await seeded();
		const a = api({
			summary: 's',
			project_memory: '- uses SvelteKit\n',
			global_memory_changed: false,
			global_memory: '- something else\n'
		});
		const result = await runStopHook(deps(store, a.fetch), 'c1', project);
		expect(result.globalMemoryChanged).toBe(false);
		expect(result.projectMemoryChanged).toBe(false);
		expect((await store.getMemory('global')).body).toBe('- lives in Budapest\n');
	});

	it('refuses to empty a non-empty memory document', async () => {
		const store = await seeded();
		const a = api({
			summary: 's',
			project_memory: '  ',
			global_memory_changed: true,
			global_memory: ''
		});
		const result = await runStopHook(deps(store, a.fetch), 'c1', project);
		expect(result).toMatchObject({ projectMemoryChanged: false, globalMemoryChanged: false });
		expect((await store.getMemory('p1')).body).toBe('- uses SvelteKit\n');
	});

	it('keeps a note saved while the summary was being written', async () => {
		const store = await seeded();
		const a = api({
			summary: 's',
			project_memory: '- uses SvelteKit\n- launch on Friday\n',
			global_memory_changed: false,
			global_memory: ''
		});
		const d = deps(store, a.fetch);
		const fetchFn = d.fetch;
		d.fetch = async (...args: Parameters<typeof fetch>) => {
			await store.updateMemory('p1', (b) => `${b}- late note\n`, 1);
			return fetchFn(...args);
		};
		await runStopHook(d, 'c1', project);
		expect((await store.getMemory('p1')).body).toBe(
			'- uses SvelteKit\n- launch on Friday\n- late note\n'
		);
	});

	it('reports API errors without touching anything', async () => {
		const store = await seeded();
		const a = api(() => new Response('{"error":{"message":"model not found"}}', { status: 404 }));
		await expect(runStopHook(deps(store, a.fetch), 'c1', project)).rejects.toThrow(
			'HTTP 404: model not found'
		);
		expect((await store.getConversation('c1'))?.summary).toBeUndefined();
		expect((await store.getMemory('p1')).body).toBe('- uses SvelteKit\n');
	});

	it('rejects malformed output', async () => {
		const store = await seeded();
		const a = api(() => new Response(JSON.stringify({ output_text: '{"summary": 1}' })));
		await expect(runStopHook(deps(store, a.fetch), 'c1', project)).rejects.toThrow(StopHookError);
	});

	it('does nothing for a conversation without transcript', async () => {
		const store = createMemoryStore();
		await store.saveConversation({ id: 'c2', projectId: 'p1', startedAt: 0, endedAt: 1 });
		const a = api(() => new Response('{}'));
		await expect(runStopHook(deps(store, a.fetch), 'c2', project)).rejects.toThrow(
			'Nothing to summarise.'
		);
		expect(a.requests).toEqual([]);
	});
});

describe('helpers', () => {
	it('reads output_text or the message content parts, skipping refusals', () => {
		expect(responseText({ output_text: 'a' })).toBe('a');
		expect(
			responseText({
				output: [
					{ type: 'reasoning' },
					{
						content: [
							{ type: 'output_text', text: 'b' },
							{ type: 'refusal', text: 'no' }
						]
					}
				]
			})
		).toBe('b');
		expect(responseText(null)).toBe('');
	});

	it('parses a valid summary and rejects others', () => {
		const ok = {
			summary: 's',
			project_memory: 'p',
			global_memory_changed: false,
			global_memory: ''
		};
		expect(parseSummary(JSON.stringify(ok))).toEqual(ok);
		expect(() => parseSummary('nope')).toThrow('not valid JSON');
	});

	it('merges lines added since the rewrite started', () => {
		expect(mergeMemory('- a\n', '- a\n- b\n', '- a\n- c\n')).toBe('- a\n- c\n- b\n');
		expect(mergeMemory('- a\n', '- a\n', '- c\n')).toBe('- c\n');
		expect(mergeMemory('', '', '')).toBe('');
	});
});
