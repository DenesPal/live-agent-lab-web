import { describe, expect, it } from 'vitest';
import type { TokenUsage } from '#lib/store/index.ts';
import { conversationDelta } from './usage-totals';

const used: TokenUsage = {
	model: 'gpt-6-luna',
	requests: 2,
	inputTokens: 100,
	cachedInputTokens: 10,
	outputTokens: 20,
	reasoningTokens: 5,
	webSearchCalls: 1
};

describe('conversationDelta', () => {
	it('takes the reported seconds, the voice model and the reasoning usage', () => {
		const d = conversationDelta({
			startedAt: 0,
			endedAt: 600_000,
			voiceModel: 'gpt-live-1.1',
			usage: { active_seconds: 540, paused_seconds: 60, seconds: 600 },
			backendUsage: [used]
		});
		expect(d).toEqual({
			conversations: 1,
			reasoning: [used],
			voice: { model: 'gpt-live-1.1', activeSeconds: 540, standbySeconds: 60 }
		});
	});

	it('counts by length when the session reported nothing', () => {
		const d = conversationDelta({ startedAt: 0, endedAt: 120_000, voiceModel: 'gpt-live-1.1' });
		expect(d?.voice).toEqual({ model: 'gpt-live-1.1', activeSeconds: 120, standbySeconds: 0 });
	});

	it('counts only reported usage for a discarded conversation, and not as a conversation', () => {
		expect(
			conversationDelta({ startedAt: 0, endedAt: 5000, voiceModel: 'gpt-live-1.1' }, true)
		).toBeUndefined();
		const d = conversationDelta(
			{ voiceModel: 'gpt-live-1.1', usage: { seconds: 15 }, startedAt: 0, endedAt: 5000 },
			true
		);
		expect(d).toMatchObject({ conversations: 0, voice: { activeSeconds: 15 } });
	});

	it('is undefined without usage', () => {
		expect(conversationDelta({})).toBeUndefined();
	});
});
