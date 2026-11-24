import { describe, expect, it } from 'vitest';
import type { TokenUsage } from '#lib/store/index.ts';
import {
	costLabel,
	estimateTotals,
	estimateCost,
	formatSeconds,
	formatTokens,
	formatUsd,
	formatUsdDetail,
	livePrice,
	percent,
	tokenCost,
	tokenPrice
} from './pricing';

const tokens = (model: string, over: Partial<TokenUsage> = {}): TokenUsage => ({
	model,
	requests: 1,
	inputTokens: 1_000_000,
	cachedInputTokens: 0,
	outputTokens: 0,
	reasoningTokens: 0,
	webSearchCalls: 0,
	...over
});

describe('price lookup', () => {
	it('finds models by id, case and dated snapshot aside', () => {
		expect(livePrice('gpt-live-1.1')).toEqual({ active: 0.05, standby: 0.02 });
		expect(tokenPrice('GPT-6-Luna')).toEqual({ input: 0.1, cachedInput: 0.01, output: 0.5 });
		expect(tokenPrice('gpt-6-luna-2026-09-22')).toEqual(tokenPrice('gpt-6-luna'));
		expect(tokenPrice('gpt-7-nova')).toBeUndefined();
		// Object prototype keys are not models.
		expect(tokenPrice('constructor')).toBeUndefined();
	});
});

describe('tokenCost', () => {
	it('prices uncached input, cached input and output separately', () => {
		// gpt-6.1-terra: $1 in, $0.05 cached, $5 out per 1M.
		const usd = tokenCost(
			tokens('gpt-6.1-terra', {
				inputTokens: 1_000_000,
				cachedInputTokens: 600_000,
				outputTokens: 100_000,
				reasoningTokens: 40_000
			})
		);
		expect(usd).toBeCloseTo(0.4 + 0.03 + 0.5, 10);
	});

	it('is undefined for a model without a price', () => {
		expect(tokenCost(tokens('mystery'))).toBeUndefined();
	});
});

describe('estimateCost', () => {
	it('adds voice minutes, reasoning, web search and the summary', () => {
		const e = estimateCost({
			voiceModel: 'gpt-live-1.1',
			usage: { active_seconds: 540, paused_seconds: 60, seconds: 600 },
			backendUsage: [
				tokens('gpt-6-luna', {
					inputTokens: 100_000,
					cachedInputTokens: 80_000,
					outputTokens: 4_000,
					webSearchCalls: 2
				})
			],
			summaryUsage: [tokens('gpt-6-luna', { inputTokens: 10_000, outputTokens: 1_000 })]
		});
		expect(e).toBeDefined();
		// Voice: 9 min × $0.05 + 1 min × $0.02 = $0.47.
		expect(e!.voices[0]).toMatchObject({
			activeSeconds: 540,
			standbySeconds: 60,
			modelAssumed: false
		});
		expect(e!.voices[0].usd).toBeCloseTo(0.47, 10);
		// Reasoning: 20k × 0.1 + 80k × 0.01 + 4k × 0.5, per 1M = $0.0048.
		expect(e!.tokens[0]).toMatchObject({ purpose: 'reasoning' });
		expect(e!.tokens[0].usd).toBeCloseTo(0.0048, 10);
		// Summary: 10k × 0.1 + 1k × 0.5, per 1M = $0.0015.
		expect(e!.tokens[1]).toMatchObject({ purpose: 'summary' });
		expect(e!.tokens[1].usd).toBeCloseTo(0.0015, 10);
		expect(e!.webSearchCalls).toBe(2);
		expect(e!.webSearchUsd).toBeCloseTo(0.02, 10);
		expect(e!.usd).toBeCloseTo(0.47 + 0.0048 + 0.0015 + 0.02, 10);
		expect(e!.partial).toBe(false);
		expect(e!.reasoningRecorded).toBe(true);
		expect(e!.voices[0]).toMatchObject({ source: 'reported', mayBeIncomplete: false });
		expect(e).toMatchObject({
			inputTokens: 110_000,
			cachedInputTokens: 80_000,
			outputTokens: 5_000
		});
	});

	it('marks the estimate partial when a model has no price, never pricing it at $0', () => {
		const e = estimateCost({
			voiceModel: 'gpt-live-9',
			usage: { seconds: 60 },
			backendUsage: [tokens('gpt-6-luna'), tokens('mystery')]
		})!;
		expect(e.voices[0]?.usd).toBeUndefined();
		expect(e.tokens[1].usd).toBeUndefined();
		expect(e.partial).toBe(true);
		expect(e.usd).toBeCloseTo(0.1, 10);
		expect(costLabel(e)).toBe('≈ $0.10+');
	});

	it('does not count an unpriced model that used no tokens', () => {
		const e = estimateCost({
			voiceModel: 'gpt-live-1.1',
			usage: { seconds: 60 },
			backendUsage: [tokens('mystery', { inputTokens: 0, webSearchCalls: 1 })]
		})!;
		expect(e.partial).toBe(false);
		expect(e.usd).toBeCloseTo(0.05 + 0.01, 10);
	});

	it('prices older conversations by voice time with the default model', () => {
		const e = estimateCost({ usage: { active_seconds: 120, paused_seconds: 0, seconds: 120 } })!;
		expect(e.reasoningRecorded).toBe(false);
		expect(e.voices[0]).toMatchObject({ model: 'gpt-live-1.1', modelAssumed: true });
		expect(e.usd).toBeCloseTo(0.1, 10);
		expect(e.tokens).toEqual([]);
	});

	it('keeps "not recorded" for an older conversation whose summary ran after the update', () => {
		const e = estimateCost({ usage: { seconds: 60 }, summaryUsage: [tokens('gpt-6-luna')] })!;
		expect(e.reasoningRecorded).toBe(false);
	});

	it('never prices voice time at $0 when the session reported no usage', () => {
		// Dropped before the first usage report: priced by the conversation's length.
		const dropped = estimateCost({
			voiceModel: 'gpt-live-1.1',
			startedAt: 0,
			endedAt: 120_000,
			endReason: 'dropped',
			backendUsage: []
		})!;
		expect(dropped.voices[0]).toMatchObject({ source: 'length', activeSeconds: 120 });
		expect(dropped.usd).toBeCloseTo(0.1, 10);
		expect(dropped.partial).toBe(false);
		// No end time either: not priced, and the total says so.
		const open = estimateCost({ voiceModel: 'gpt-live-1.1', startedAt: 0, backendUsage: [] })!;
		expect(open.voices[0]).toMatchObject({ source: 'missing' });
		expect(open.voices[0]?.usd).toBeUndefined();
		expect(open.partial).toBe(true);
		expect(costLabel(open)).toBe('cost not priced');
	});

	it('flags voice time that may be cut short by a drop or an error', () => {
		const e = estimateCost({
			voiceModel: 'gpt-live-1.1',
			endReason: 'error',
			usage: { seconds: 60 },
			backendUsage: []
		})!;
		expect(e.voices[0]?.mayBeIncomplete).toBe(true);
	});

	it('prices an older conversation without usage by its length, as the default model', () => {
		const e = estimateCost({ startedAt: 0, endedAt: 60_000 })!;
		expect(e.voices[0]).toMatchObject({
			source: 'length',
			modelAssumed: true,
			model: 'gpt-live-1.1'
		});
		expect(e.usd).toBeCloseTo(0.05, 10);
		expect(e.reasoningRecorded).toBe(false);
	});

	it('is undefined without any usage', () => {
		expect(estimateCost({})).toBeUndefined();
		expect(estimateCost({ usage: { total_tokens: 3 } })).toBeUndefined();
	});

	it('still estimates when only tokens were recorded', () => {
		const e = estimateCost({ summaryUsage: [tokens('gpt-6-luna')] })!;
		expect(e.voices[0]).toBeUndefined();
		expect(e.usd).toBeCloseTo(0.1, 10);
	});
});

describe('formatting', () => {
	it('formats dollars', () => {
		expect(formatUsd(0)).toBe('$0.00');
		expect(formatUsd(0.004)).toBe('< $0.01');
		expect(formatUsd(0.536)).toBe('$0.54');
		expect(formatUsd(12.3)).toBe('$12.30');
		expect(formatUsdDetail(0.0048)).toBe('$0.005');
		expect(formatUsdDetail(0.0001)).toBe('< $0.001');
		expect(formatUsdDetail(3.456)).toBe('$3.46');
	});

	it('labels the header', () => {
		const base = estimateCost({ voiceModel: 'gpt-live-1.1', usage: { seconds: 600 } })!;
		expect(costLabel(base)).toBe('≈ $0.50');
		expect(costLabel({ ...base, usd: 0.001 })).toBe('< $0.01');
		expect(costLabel({ ...base, usd: 0, partial: true })).toBe('cost not priced');
	});

	it('formats tokens, seconds and percentages', () => {
		expect(formatTokens(950)).toBe('950');
		expect(formatTokens(12_345)).toBe('12.3k');
		expect(formatTokens(1000)).toBe('1k');
		expect(formatTokens(999_999)).toBe('1M');
		expect(formatTokens(1_250_000)).toBe('1.3M');
		expect(formatSeconds(45)).toBe('45 s');
		expect(formatSeconds(580)).toBe('9 min 40 s');
		expect(formatSeconds(720)).toBe('12 min');
		expect(percent(1, 3)).toBe(33);
		expect(percent(5, 0)).toBe(0);
	});
});

describe('estimateTotals', () => {
	const empty = { since: 0, conversations: 0, voice: [], reasoning: [], summary: [] };

	it('is undefined when nothing was counted', () => {
		expect(estimateTotals(empty)).toBeUndefined();
	});

	it('prices each voice model, reasoning and summary usage', () => {
		const e = estimateTotals({
			since: 1,
			conversations: 3,
			voice: [
				{ model: 'gpt-live-1.1', sessions: 2, activeSeconds: 540, standbySeconds: 60 },
				{ model: 'gpt-live-9', sessions: 1, activeSeconds: 60, standbySeconds: 0 }
			],
			reasoning: [tokens('gpt-6-luna', { webSearchCalls: 2 })],
			summary: [tokens('gpt-6-luna')]
		})!;
		expect(e.voices.map((v) => v.sessions)).toEqual([2, 1]);
		expect(e.voices[1].usd).toBeUndefined();
		expect(e.partial).toBe(true);
		// 0.47 voice + 0.1 + 0.1 tokens + 2 searches at $0.01
		expect(e.usd).toBeCloseTo(0.47 + 0.2 + 0.02, 10);
		expect(e.reasoningRecorded).toBe(true);
	});
});
