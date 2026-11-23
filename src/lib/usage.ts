// Usage as the API reports it, turned into numbers (#88): seconds of a
// GPT-Live session, and token counts of Responses API replies (the delegated
// reasoning calls and the stop hook). docs/gpt-live-protocol.md §9.
import type { JsonValue, TokenUsage } from '#lib/store/index.ts';

type Obj = { readonly [key: string]: unknown };

const isObject = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A non-negative finite number, or 0. */
const count = (v: unknown): number =>
	typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;

export interface LiveSeconds {
	/** Billed at the active rate: speech, silence before the idle timeout, waiting on the backend. */
	active: number;
	/** Billed at the lower standby rate (inference paused). */
	standby: number;
}

/**
 * The seconds in a GPT-Live `usage` object, or undefined when it has none.
 * Real sessions report `{ active_seconds, paused_seconds, seconds }`; the
 * Microsoft reference shows only `{ seconds }`, which is then counted as
 * active (the higher rate), less any paused seconds.
 */
export function liveSeconds(usage: JsonValue | undefined): LiveSeconds | undefined {
	if (!isObject(usage)) return undefined;
	const hasActive = typeof usage.active_seconds === 'number';
	if (!hasActive && typeof usage.seconds !== 'number') return undefined;
	const standby = count(usage.paused_seconds);
	const active = hasActive
		? count(usage.active_seconds)
		: Math.max(0, count(usage.seconds) - standby);
	return { active, standby };
}

/** Response events that end a response and carry its final `usage`. */
export const RESPONSE_DONE_EVENTS: ReadonlySet<string> = new Set([
	'response.completed',
	'response.incomplete',
	'response.failed'
]);

/**
 * The token usage of one Responses API reply (the `response` object), or
 * undefined when it reports none. `fallbackModel` names the model when the
 * reply doesn't.
 */
export function responseUsage(response: unknown, fallbackModel = ''): TokenUsage | undefined {
	if (!isObject(response)) return undefined;
	const usage = isObject(response.usage) ? response.usage : undefined;
	const toolUsage = isObject(response.tool_usage) ? response.tool_usage : undefined;
	const webSearch = isObject(toolUsage?.web_search) ? toolUsage.web_search : undefined;
	const webSearchCalls = count(webSearch?.num_requests);
	if (!usage && webSearchCalls === 0) return undefined;
	const inputDetails = isObject(usage?.input_tokens_details) ? usage.input_tokens_details : {};
	const outputDetails = isObject(usage?.output_tokens_details) ? usage.output_tokens_details : {};
	const inputTokens = count(usage?.input_tokens);
	const outputTokens = count(usage?.output_tokens);
	const model = typeof response.model === 'string' ? response.model.trim() : '';
	return {
		model: model || fallbackModel.trim() || 'unknown',
		requests: 1,
		inputTokens,
		cachedInputTokens: Math.min(inputTokens, count(inputDetails.cached_tokens)),
		outputTokens,
		reasoningTokens: Math.min(outputTokens, count(outputDetails.reasoning_tokens)),
		webSearchCalls
	};
}

/** `list` with `add` summed into the entry for the same model (a new array; the input is unchanged). */
export function addUsage(list: readonly TokenUsage[] | undefined, add: TokenUsage): TokenUsage[] {
	const out = (list ?? []).map((u) => ({ ...u }));
	const same = out.find((u) => u.model === add.model);
	if (!same) return [...out, { ...add }];
	same.requests += add.requests;
	same.inputTokens += add.inputTokens;
	same.cachedInputTokens += add.cachedInputTokens;
	same.outputTokens += add.outputTokens;
	same.reasoningTokens += add.reasoningTokens;
	same.webSearchCalls += add.webSearchCalls;
	return out;
}
