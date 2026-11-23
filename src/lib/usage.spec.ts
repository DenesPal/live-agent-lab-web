import { describe, expect, it } from 'vitest';
import { addUsage, liveSeconds, responseUsage } from './usage';

describe('liveSeconds', () => {
	it('reads active and paused seconds as logged by real sessions', () => {
		expect(liveSeconds({ active_seconds: 30, paused_seconds: 12, seconds: 42 })).toEqual({
			active: 30,
			standby: 12
		});
	});

	it('counts plain seconds as active, less any paused seconds', () => {
		expect(liveSeconds({ seconds: 128 })).toEqual({ active: 128, standby: 0 });
		expect(liveSeconds({ seconds: 100, paused_seconds: 40 })).toEqual({ active: 60, standby: 40 });
	});

	it('returns undefined without seconds, and ignores junk values', () => {
		expect(liveSeconds(undefined)).toBeUndefined();
		expect(liveSeconds({ total_tokens: 42 })).toBeUndefined();
		expect(liveSeconds([1, 2])).toBeUndefined();
		expect(liveSeconds({ active_seconds: -5, paused_seconds: 'x' })).toEqual({
			active: 0,
			standby: 0
		});
	});
});

describe('responseUsage', () => {
	const response = {
		id: 'resp_1',
		model: 'gpt-6-luna',
		usage: {
			input_tokens: 1200,
			input_tokens_details: { cached_tokens: 1000 },
			output_tokens: 80,
			output_tokens_details: { reasoning_tokens: 30 },
			total_tokens: 1280
		},
		tool_usage: { web_search: { num_requests: 2 } }
	};

	it('reads the Responses API usage fields', () => {
		expect(responseUsage(response)).toEqual({
			model: 'gpt-6-luna',
			requests: 1,
			inputTokens: 1200,
			cachedInputTokens: 1000,
			outputTokens: 80,
			reasoningTokens: 30,
			webSearchCalls: 2
		});
	});

	it('falls back to the given model, then to "unknown"', () => {
		expect(responseUsage({ usage: { input_tokens: 1 } }, 'gpt-6-sol')?.model).toBe('gpt-6-sol');
		expect(responseUsage({ model: ' ', usage: { input_tokens: 1 } })?.model).toBe('unknown');
	});

	it('returns undefined without usage or searches', () => {
		expect(responseUsage({ id: 'r', usage: null })).toBeUndefined();
		expect(responseUsage({ usage: null, tool_usage: { web_search: { num_requests: 0 } } })).toBe(
			undefined
		);
		expect(responseUsage('nope')).toBeUndefined();
	});

	it('counts web searches even when token usage is missing', () => {
		expect(
			responseUsage({ usage: null, tool_usage: { web_search: { num_requests: 1 } } }, 'm')
		).toMatchObject({ inputTokens: 0, webSearchCalls: 1 });
	});

	it('never reports more cached or reasoning tokens than the totals', () => {
		const u = responseUsage({
			usage: {
				input_tokens: 10,
				input_tokens_details: { cached_tokens: 50 },
				output_tokens: 5,
				output_tokens_details: { reasoning_tokens: 9 }
			}
		});
		expect(u).toMatchObject({ cachedInputTokens: 10, reasoningTokens: 5 });
	});
});

describe('addUsage', () => {
	const u = (model: string, n: number) => ({
		model,
		requests: 1,
		inputTokens: n,
		cachedInputTokens: n / 2,
		outputTokens: n / 10,
		reasoningTokens: 0,
		webSearchCalls: 1
	});

	it('sums per model, keeping first-use order, without changing the input', () => {
		const first = addUsage(undefined, u('a', 100));
		const second = addUsage(first, u('b', 10));
		const third = addUsage(second, u('a', 100));
		expect(third.map((x) => [x.model, x.requests, x.inputTokens, x.webSearchCalls])).toEqual([
			['a', 2, 200, 2],
			['b', 1, 10, 1]
		]);
		expect(second[0].inputTokens).toBe(100);
	});
});
