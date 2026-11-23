import { render } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import { estimateCost } from '#lib/pricing.ts';
import CostBreakdown from './CostBreakdown.svelte';

const rows = (container: HTMLElement) =>
	[...container.querySelectorAll('tbody tr')].map((tr) =>
		[...tr.children]
			.map((cell) => cell.textContent)
			.join(' ')
			.replace(/\s+/g, ' ')
			.trim()
	);

describe('CostBreakdown', () => {
	it('lists voice, reasoning, web search and summary with the total', () => {
		const estimate = estimateCost({
			voiceModel: 'gpt-live-1.1',
			usage: { active_seconds: 580, paused_seconds: 20, seconds: 600 },
			backendUsage: [
				{
					model: 'gpt-6-luna',
					requests: 4,
					inputTokens: 120_400,
					cachedInputTokens: 98_700,
					outputTokens: 3_200,
					reasoningTokens: 1_100,
					webSearchCalls: 2
				}
			],
			summaryUsage: [
				{
					model: 'gpt-6-luna',
					requests: 1,
					inputTokens: 8_100,
					cachedInputTokens: 0,
					outputTokens: 900,
					reasoningTokens: 0,
					webSearchCalls: 0
				}
			]
		})!;
		const { container } = render(CostBreakdown, { estimate });
		expect(rows(container)).toEqual([
			'Voice gpt-live-1.1 9 min 40 s active · 20 s standby $0.490',
			'Reasoning gpt-6-luna 4 calls · 120.4k read (82% cached) · 3.2k written (1.1k reasoning) $0.005',
			'Web search 2 searches $0.020',
			'Summary gpt-6-luna 1 call · 8.1k read (0% cached) · 900 written $0.001'
		]);
		expect(
			[...container.querySelectorAll('tfoot tr > *')].map((cell) => cell.textContent?.trim())
		).toEqual(['Estimated total', '$0.516']);
		expect(container.textContent).toContain('128.5k read, 77% of them cached');
		expect(container.textContent).toMatch(/estimate from OpenAI's list prices as of/);
	});

	it('says what an older conversation is missing and which models have no price', () => {
		const old = estimateCost({ usage: { seconds: 60 } })!;
		const { container } = render(CostBreakdown, { estimate: old });
		expect(rows(container)).toEqual([
			'Voice gpt-live-1.1 1 min active · 0 s standby · model not recorded, priced as the default $0.050',
			"Reasoning tokens and web searches and the summary weren't recorded for conversations from before cost tracking, so they aren't included."
		]);

		const unpriced = estimateCost({
			voiceModel: 'gpt-live-9',
			usage: { seconds: 60 },
			backendUsage: []
		})!;
		const second = render(CostBreakdown, { estimate: unpriced });
		expect(second.container.textContent).toContain('not priced');
		expect(second.container.textContent).toContain('+ unpriced');
		expect(second.container.querySelector('section > p:last-child')?.textContent).toMatch(
			/your OpenAI bill has the real figure\. Parts without a price aren't included\.$/
		);
		expect(second.container.textContent).not.toContain("weren't recorded");
	});
});
