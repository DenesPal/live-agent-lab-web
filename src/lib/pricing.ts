// Estimated dollar cost of a conversation (#88). The API returns usage, never
// a price, so this multiplies usage by OpenAI's list prices below.
//
// UPDATE HERE when OpenAI changes prices or a new model is used: edit the
// tables and PRICES_AS_OF. Source: OpenAI's API pricing page (and the GPT-Live
// cost guide for the per-minute rates). A model missing from the tables shows
// as "not priced" in the app, never as $0. Not modelled: long-context rates
// (requests over 272K input tokens), cache-write surcharges, Batch/Flex/
// priority tiers, and the 15 s billed at session creation (credited later).
import type { Conversation, TokenUsage, UsageTotals } from '#lib/store/index.ts';
import { DEFAULT_SETTINGS } from '#lib/store/index.ts';
import { liveSeconds } from '#lib/usage.ts';

/** When the tables were last checked against OpenAI's pricing (YYYY-MM-DD). */
export const PRICES_AS_OF = '2026-11-23';

/** GPT-Live, USD per minute, billed per second. */
export interface LivePrice {
	active: number;
	standby: number;
}

/** USD per 1M tokens. Cached input is the prompt-cache read rate. */
export interface TokenPrice {
	input: number;
	cachedInput: number;
	output: number;
}

export const LIVE_PRICES: Readonly<Record<string, LivePrice>> = {
	'gpt-live-1': { active: 0.05, standby: 0.02 },
	'gpt-live-1.1': { active: 0.05, standby: 0.02 }
};

export const TOKEN_PRICES: Readonly<Record<string, TokenPrice>> = {
	'gpt-6.2-astra': { input: 8, cachedInput: 0.4, output: 40 },
	'gpt-6.2-sol': { input: 2, cachedInput: 0.1, output: 10 },
	'gpt-6.1-sol': { input: 2, cachedInput: 0.1, output: 10 },
	'gpt-6.1-terra': { input: 1, cachedInput: 0.05, output: 5 },
	'gpt-6-astra': { input: 10, cachedInput: 1, output: 50 },
	'gpt-6-sol': { input: 2, cachedInput: 0.2, output: 10 },
	'gpt-6-luna': { input: 0.1, cachedInput: 0.01, output: 0.5 },
	// Promotional price, listed through at least 2026-11-21.
	'gpt-5.6-sol': { input: 4, cachedInput: 0.4, output: 20 },
	'gpt-5.6-terra': { input: 2, cachedInput: 0.2, output: 12 },
	'gpt-5.6-luna': { input: 0.2, cachedInput: 0.02, output: 1.2 }
};

/** Built-in web search, USD per call ($10 per 1,000); the pages it reads count as input tokens. */
export const WEB_SEARCH_PER_CALL = 0.01;

/** A dated snapshot id (`gpt-6-luna-2026-09-22`) is priced as its base model. */
const SNAPSHOT_DATE = /-\d{4}-\d{2}-\d{2}$/;

function lookup<T>(table: Readonly<Record<string, T>>, model: string): T | undefined {
	const id = model.trim().toLowerCase();
	if (Object.hasOwn(table, id)) return table[id];
	const base = id.replace(SNAPSHOT_DATE, '');
	return Object.hasOwn(table, base) ? table[base] : undefined;
}

export const livePrice = (model: string) => lookup(LIVE_PRICES, model);
export const tokenPrice = (model: string) => lookup(TOKEN_PRICES, model);

/** USD for one model's token usage, or undefined when the model has no price. */
export function tokenCost(usage: TokenUsage): number | undefined {
	const price = tokenPrice(usage.model);
	if (!price) return undefined;
	const cached = Math.min(usage.cachedInputTokens, usage.inputTokens);
	return (
		((usage.inputTokens - cached) * price.input +
			cached * price.cachedInput +
			usage.outputTokens * price.output) /
		1_000_000
	);
}

export interface VoiceCost {
	model: string;
	/** The conversation didn't record its voice model (before #88); the default was assumed. */
	modelAssumed: boolean;
	activeSeconds: number;
	standbySeconds: number;
	/**
	 * Where the seconds come from: the API's usage (`reported`), the
	 * conversation's length because the session reported none (`length`,
	 * counted as active), or nowhere (`missing`, not priced).
	 */
	source: 'reported' | 'length' | 'missing';
	/** The session ended early (dropped, error), after its last usage report. */
	mayBeIncomplete: boolean;
	/** Sessions summed in this row; set on the global totals only (#124). */
	sessions?: number;
	/** Undefined when the model has no price or the time is missing. */
	usd?: number;
}

export interface TokenCost extends TokenUsage {
	purpose: 'reasoning' | 'summary';
	/** Undefined when the model has no price. */
	usd?: number;
}

export interface CostEstimate {
	/** Sum of every priced part, web search included. */
	usd: number;
	/** Some part has no price, so `usd` is a lower bound. */
	partial: boolean;
	/** One entry per voice model; none when the session reported no usage. */
	voices: VoiceCost[];
	/** Reasoning first, then summary, each in the order the models were first used. */
	tokens: TokenCost[];
	webSearchCalls: number;
	webSearchUsd: number;
	/** False for conversations from before reasoning usage was recorded (#88). */
	reasoningRecorded: boolean;
	/** Token totals across every model. */
	inputTokens: number;
	cachedInputTokens: number;
	outputTokens: number;
	reasoningTokens: number;
}

/** The estimated cost of a conversation, or undefined when it has no usage at all. */
export function estimateCost(
	c: Partial<
		Pick<
			Conversation,
			| 'startedAt'
			| 'endedAt'
			| 'endReason'
			| 'usage'
			| 'voiceModel'
			| 'backendUsage'
			| 'summaryUsage'
		>
	>
): CostEstimate | undefined {
	const seconds = liveSeconds(c.usage);
	// Set from #88 on, so a conversation without it is older and has no voice model or reasoning usage.
	const recordedModel = c.voiceModel?.trim();
	const reasoningRecorded = c.backendUsage !== undefined;
	const length =
		c.endedAt !== undefined && c.startedAt !== undefined
			? Math.max(0, (c.endedAt - c.startedAt) / 1000)
			: undefined;
	if (
		!seconds &&
		length === undefined &&
		!recordedModel &&
		!reasoningRecorded &&
		c.summaryUsage === undefined
	) {
		return undefined;
	}

	let voice: VoiceCost | undefined;
	const model = recordedModel || DEFAULT_SETTINGS.voiceModel;
	const price = livePrice(model);
	const mayBeIncomplete = c.endReason === 'dropped' || c.endReason === 'error';
	if (seconds) {
		voice = {
			model,
			modelAssumed: !recordedModel,
			activeSeconds: seconds.active,
			standbySeconds: seconds.standby,
			source: 'reported',
			mayBeIncomplete,
			usd: price && (seconds.active * price.active + seconds.standby * price.standby) / 60
		};
	} else if (recordedModel || length !== undefined) {
		// No usage report (dropped early, session.closed timed out, or an older conversation
		// without one): the time was still billed, so fall back to the conversation's length, never $0.
		voice = {
			model,
			modelAssumed: !recordedModel,
			activeSeconds: length ?? 0,
			standbySeconds: 0,
			source: length === undefined ? 'missing' : 'length',
			mayBeIncomplete: false,
			usd: length === undefined || !price ? undefined : (length * price.active) / 60
		};
	}
	return assemble(
		voice ? [voice] : [],
		c.backendUsage ?? [],
		c.summaryUsage ?? [],
		reasoningRecorded
	);
}

/** Prices the parts and sums them; shared by one conversation and the global totals (#124). */
function assemble(
	voices: VoiceCost[],
	reasoningUsage: readonly TokenUsage[],
	summaryUsage: readonly TokenUsage[],
	reasoningRecorded: boolean
): CostEstimate {
	const tokens: TokenCost[] = [
		...reasoningUsage.map((u) => ({ ...u, purpose: 'reasoning' as const })),
		...summaryUsage.map((u) => ({ ...u, purpose: 'summary' as const }))
	].map((u) => ({ ...u, usd: tokenCost(u) }));

	const webSearchCalls = tokens.reduce((n, t) => n + t.webSearchCalls, 0);
	const webSearchUsd = webSearchCalls * WEB_SEARCH_PER_CALL;
	// Priced parts; undefined where a model has no price.
	const parts = [...voices.map((v) => v.usd), ...tokens.filter(hasTokens).map((t) => t.usd)];
	const sum = (pick: (t: TokenUsage) => number) => tokens.reduce((n, t) => n + pick(t), 0);
	return {
		usd: parts.reduce<number>((n, p) => n + (p ?? 0), 0) + webSearchUsd,
		partial: parts.some((p) => p === undefined),
		voices,
		tokens,
		webSearchCalls,
		webSearchUsd,
		reasoningRecorded,
		inputTokens: sum((t) => t.inputTokens),
		cachedInputTokens: sum((t) => t.cachedInputTokens),
		outputTokens: sum((t) => t.outputTokens),
		reasoningTokens: sum((t) => t.reasoningTokens)
	};
}

/**
 * The estimated cost of everything counted in the global totals (#124), or
 * undefined when nothing was counted yet. Several voice models and sessions
 * add up, so the voice rows say how many sessions they cover.
 */
export function estimateTotals(t: UsageTotals): CostEstimate | undefined {
	if (t.voice.length === 0 && t.reasoning.length === 0 && t.summary.length === 0) return undefined;
	const voices = t.voice.map((v): VoiceCost => {
		const price = livePrice(v.model);
		return {
			model: v.model,
			modelAssumed: false,
			activeSeconds: v.activeSeconds,
			standbySeconds: v.standbySeconds,
			source: 'reported',
			mayBeIncomplete: false,
			sessions: v.sessions,
			usd: price && (v.activeSeconds * price.active + v.standbySeconds * price.standby) / 60
		};
	});
	return assemble(voices, t.reasoning, t.summary, true);
}

/** Token usage that costs something (an entry with only web searches is priced by the search rate). */
const hasTokens = (t: TokenUsage) => t.inputTokens > 0 || t.outputTokens > 0;

/** `$0.54`, `$12.30`; amounts under a cent as `< $0.01` (and exactly 0 as `$0.00`). */
export function formatUsd(usd: number): string {
	if (usd > 0 && usd < 0.005) return '< $0.01';
	return `$${usd.toFixed(2)}`;
}

/** Finer, for the breakdown: three decimals under a dollar (`$0.004`), else two. */
export function formatUsdDetail(usd: number): string {
	if (usd > 0 && usd < 0.0005) return '< $0.001';
	return usd < 1 ? `$${usd.toFixed(3)}` : `$${usd.toFixed(2)}`;
}

/** `950`, `12.3k`, `1.2M`. */
export function formatTokens(n: number): string {
	if (n < 1000) return String(Math.round(n));
	if (n < 999_950) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
	return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
}

/** `45 s`, `9 min 40 s`, `12 min`. */
export function formatSeconds(seconds: number): string {
	const s = Math.round(seconds);
	if (s < 60) return `${s} s`;
	const min = Math.floor(s / 60);
	const rest = s % 60;
	return rest ? `${min} min ${rest} s` : `${min} min`;
}

/** Whole percent of `part` in `whole`; 0 when `whole` is 0. */
export function percent(part: number, whole: number): number {
	return whole > 0 ? Math.round((part / whole) * 100) : 0;
}

/** The header text: `≈ $0.54`, `< $0.01`, with `+` when some part has no price. */
export function costLabel(e: CostEstimate): string {
	if (e.partial && e.usd === 0) return 'cost not priced';
	const usd = formatUsd(e.usd);
	return `${usd.startsWith('<') ? '' : '≈ '}${usd}${e.partial ? '+' : ''}`;
}
