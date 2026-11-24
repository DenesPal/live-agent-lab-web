// What one conversation adds to the global usage totals (#124).
import { estimateCost } from '#lib/pricing.ts';
import type { Conversation, UsageDelta } from '#lib/store/index.ts';

type Counted = Partial<
	Pick<
		Conversation,
		'startedAt' | 'endedAt' | 'endReason' | 'usage' | 'voiceModel' | 'backendUsage'
	>
>;

/**
 * The voice time and reasoning tokens of a finished conversation, priced the
 * way its own cost estimate is: a session that reported no usage counts by the
 * conversation's length. With `reportedOnly` (a conversation that is being
 * thrown away, which never counts as one) only reported usage counts. The
 * summary is left out: the stop hook adds it call by call. Undefined when
 * there is nothing to add.
 */
export function conversationDelta(c: Counted, reportedOnly = false): UsageDelta | undefined {
	const { startedAt, endedAt, ...rest } = c;
	const estimate = estimateCost(reportedOnly ? rest : { ...rest, startedAt, endedAt });
	const voice = estimate?.voices.find((v) => v.source !== 'missing');
	const reasoning = (c.backendUsage ?? []).filter(
		(u) => u.requests > 0 || u.webSearchCalls > 0 || u.inputTokens > 0 || u.outputTokens > 0
	);
	if (!voice && reasoning.length === 0) return undefined;
	return {
		conversations: reportedOnly ? 0 : 1,
		reasoning,
		...(voice && {
			voice: {
				model: voice.model,
				activeSeconds: voice.activeSeconds,
				standbySeconds: voice.standbySeconds
			}
		})
	};
}
