// Entity types and the Store interface (docs/architecture.md §5).
// All persistence goes through `Store`; components never touch IndexedDB.
import { DEFAULT_PROJECT_INSTRUCTIONS } from '#lib/prompts/default-instructions.ts';
import { DEFAULT_LANGUAGE } from '#lib/languages.ts';
import { addUsage } from '#lib/usage.ts';

/** Any JSON value. Used for API payloads we keep but don't interpret (usage). */
export type JsonValue =
	string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/**
 * How the voice model's work reaches a backend (#137, #138): `responses`, GPT-Live runs the
 * Responses call itself; `client`, GPT-Live hands the request to the app, which runs its own tool loop.
 */
export type DelegationModeName = 'responses' | 'client';

export const DELEGATION_MODES: readonly DelegationModeName[] = ['responses', 'client'];

/** `priority` asks OpenAI for faster backend calls at a higher price; empty is the project default. */
export type ServiceTier = '' | 'priority';

export interface Settings {
	openaiKey: string;
	githubToken: string;
	/** GPT-Live voice model. */
	voiceModel: string;
	/** Reasoning model for Responses delegation. */
	reasoningModel: string;
	/** Text model for the stop-hook summary and memory update. */
	summaryModel: string;
	/** Voice name; empty means the provider default. */
	voice: string;
	/** Interface language (BCP 47). */
	uiLanguage: string;
	/** Conversation language (an English name, see `languages.ts`); never empty. */
	conversationLanguage: string;
	globalInstructions: string;
	/** API base URL, so a session endpoint can replace api.openai.com later. */
	apiBase: string;
	/** Offer OpenAI's built-in `web_search` tool to the reasoning model (#52). */
	webSearch: boolean;
	/** Offer the `draw_svg` and `draw_mermaid` tools and the Whiteboard tab (#136, #173). */
	whiteboard: boolean;
	/** How delegated work is run; projects can override it (#138). */
	delegationMode: DelegationModeName;
	/** `service_tier` of the backend calls (#138); empty leaves it out. */
	serviceTier: ServiceTier;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
	openaiKey: '',
	githubToken: '',
	voiceModel: 'gpt-live-1.1',
	reasoningModel: 'gpt-6-luna',
	summaryModel: 'gpt-6-luna',
	voice: '',
	uiLanguage: 'en',
	conversationLanguage: DEFAULT_LANGUAGE,
	globalInstructions: '',
	apiBase: 'https://api.openai.com',
	webSearch: true,
	whiteboard: true,
	delegationMode: 'responses',
	serviceTier: ''
});

/** The sidebar's width in pixels on wide screens (#170): 17rem by default, `w-68` before it could change. */
export const SIDEBAR_WIDTH_DEFAULT = 272;
export const SIDEBAR_WIDTH_MIN = 200;
export const SIDEBAR_WIDTH_MAX = 600;

/** A width the sidebar may have: whole pixels from the minimum to the maximum. */
export function clampSidebarWidth(width: number): number {
	if (!Number.isFinite(width)) return SIDEBAR_WIDTH_DEFAULT;
	return Math.min(SIDEBAR_WIDTH_MAX, Math.max(SIDEBAR_WIDTH_MIN, Math.round(width)));
}

/**
 * Interface preferences of this browser (#158). Unlike `Settings` they are not configuration of
 * the assistant, and a project never overrides them.
 */
export interface UiPrefs {
	/** The left sidebar is hidden on wide screens. Small screens use a drawer that always starts closed. */
	sidebarHidden: boolean;
	/** Width of the left sidebar on wide screens, in pixels (#170). Small screens always use the default. */
	sidebarWidth: number;
}

export const DEFAULT_UI_PREFS: Readonly<UiPrefs> = Object.freeze({
	sidebarHidden: false,
	sidebarWidth: SIDEBAR_WIDTH_DEFAULT
});

/** A stored record that is missing, or holds something unexpected, falls back to the defaults. */
export function withUiDefaults(stored: Partial<UiPrefs> | undefined): UiPrefs {
	return {
		sidebarHidden: stored?.sidebarHidden === true,
		sidebarWidth:
			typeof stored?.sidebarWidth === 'number'
				? clampSidebarWidth(stored.sidebarWidth)
				: SIDEBAR_WIDTH_DEFAULT
	};
}

export type Speaker = 'user' | 'assistant';

/** `'global'` or a project id. */
export type MemoryScope = string;
export const GLOBAL_MEMORY: MemoryScope = 'global';

/** One markdown document of memory (docs/architecture.md §6). */
export interface Memory {
	scope: MemoryScope;
	body: string;
	/** Epoch ms; 0 when never saved. */
	updatedAt: number;
}

export function emptyMemory(scope: MemoryScope): Memory {
	return { scope, body: '', updatedAt: 0 };
}

/** A folder of conversations with its own settings (docs/architecture.md §5). */
export interface Project {
	id: string;
	name: string;
	/** GitHub repos as `owner/name` (used from M3). */
	repos: string[];
	/** Who the assistant is and what the project is about; new projects start with `DEFAULT_PROJECT_INSTRUCTIONS`. */
	instructions: string;
	/** Overrides the global default when set. */
	reasoningModel?: string;
	/** Overrides the global default when set. */
	conversationLanguage?: string;
	/** Turns web search on or off for this project; unset uses the global setting. */
	webSearch?: boolean;
	/** Turns the whiteboard on or off for this project; unset uses the global setting. */
	whiteboard?: boolean;
	/** How delegated work is run in this project's new conversations; unset uses the global setting (#138). */
	delegationMode?: DelegationModeName;
	createdAt: number;
}

/** Created on first run and for M1 conversations, which had no project. */
export const DEFAULT_PROJECT_ID = 'default';

export function defaultProject(createdAt = 0): Project {
	return {
		id: DEFAULT_PROJECT_ID,
		name: 'General',
		repos: [],
		instructions: DEFAULT_PROJECT_INSTRUCTIONS,
		createdAt
	};
}

export type ToolCallStatus = 'running' | 'done' | 'error';

/** One tool call during a conversation: a function tool run by the page, a hosted MCP call or a built-in web search. */
export interface ToolCall {
	conversationId: string;
	/** The API's `call_id` (function tools) or item id (MCP and built-in calls). */
	callId: string;
	/** `save_memory`, `github.<tool>` for MCP calls, or `web_search`. */
	name: string;
	/** `function`: run by the page; `mcp`: hosted MCP; `builtin`: an OpenAI built-in tool (web search). */
	kind: 'function' | 'mcp' | 'builtin';
	/** Arguments as sent by the model (parsed when they were JSON). */
	args: JsonValue;
	status: ToolCallStatus;
	/** The activity line shown while it runs, e.g. "Saving to project memory…". */
	label: string;
	result?: JsonValue;
	error?: string;
	/** Milliseconds since the conversation started. */
	startMs: number;
	endMs?: number;
	/** The delegation this call or reply belongs to, when known (#157); typed input has none. */
	delegationId?: string;
}

/** An issue drafted in a conversation (`draft_issues`), shown as a card until it's created. */
export interface IssueDraft {
	conversationId: string;
	/** Short id the model can refer to, e.g. "D1". */
	id: string;
	/** `owner/name`. */
	repo: string;
	title: string;
	/** Markdown. */
	body: string;
	labels: string[];
	status: 'draft' | 'created';
	/** Set once the model created it through GitHub. */
	number?: number;
	url?: string;
	/** Milliseconds since the conversation started. */
	atMs: number;
}

/**
 * A GitHub issue shown as a card in a conversation (#81): one the user asked to see, or one
 * the model created. It carries what GitHub said about the real issue, unlike a draft.
 */
export interface IssueCard {
	conversationId: string;
	/** Short id within the conversation, e.g. "I1". */
	id: string;
	/** `owner/name`. */
	repo: string;
	number: number;
	/** Always `https://github.com/<repo>/issues/<number>`. */
	url: string;
	title: string;
	/** Markdown. */
	body: string;
	labels: string[];
	/** A created issue starts open. */
	state: 'open' | 'closed';
	/** `read`: an existing issue the model read; `created`: made in this conversation. */
	origin: 'read' | 'created';
	/** GitHub login of whoever opened it, when known. */
	author?: string;
	assignees: string[];
	/** Milliseconds since the conversation started. */
	atMs: number;
}

export interface Conversation {
	id: string;
	/** Owning project. M1 conversations were migrated to DEFAULT_PROJECT_ID. */
	projectId: string;
	/** Epoch milliseconds. */
	startedAt: number;
	endedAt?: number;
	/** Why the session ended: 'stopped', 'dropped', 'error', … */
	endReason?: string;
	/**
	 * Short label for the sidebar: the stop hook's 3-5 word title (#41), or the
	 * first user words until the hook has written one.
	 */
	title?: string;
	/** Error message when the session failed. */
	error?: string;
	summary?: string;
	/**
	 * Startup repair cut this conversation off (reload or closed tab) and its
	 * stop hook hasn't run yet (#33). Cleared once a summary attempt finishes.
	 */
	summaryPending?: boolean;
	/**
	 * Voice session usage as reported by the API (`session.usage.updated`, then
	 * `session.closed`), kept verbatim. Seconds, not tokens (#88).
	 */
	usage?: JsonValue;
	/** The GPT-Live model the session ran on, for pricing (#88). Unset on older conversations. */
	voiceModel?: string;
	/** Token usage of the reasoning calls the voice model delegated, per model (#88). */
	backendUsage?: TokenUsage[];
	/** Token usage of the stop hook's summary calls, per model (#88). */
	summaryUsage?: TokenUsage[];
	/**
	 * The voice and reasoning usage of this conversation is in the global
	 * totals (#124). Set together with that addition, so it is counted once.
	 */
	usageCounted?: boolean;
}

/** GPT-Live seconds on one model, summed over sessions. */
export interface VoiceTotal {
	model: string;
	sessions: number;
	activeSeconds: number;
	standbySeconds: number;
}

/**
 * Usage summed over every conversation since `since` (#124). Raw usage, not
 * dollars: it is priced when shown, so a price update applies to all of it.
 */
export interface UsageTotals {
	/** Epoch ms the count started (the first conversation counted, or the last reset); 0 when empty. */
	since: number;
	/** Conversations counted, the stop hook's later summary usage aside. */
	conversations: number;
	voice: VoiceTotal[];
	/** The delegated reasoning calls, per model. */
	reasoning: TokenUsage[];
	/** The stop hook's summary calls, per model. */
	summary: TokenUsage[];
}

/** What one conversation, or one summary call, adds to the totals. */
export type UsageDelta = Partial<Omit<UsageTotals, 'since' | 'voice'>> & {
	voice?: Omit<VoiceTotal, 'sessions'>;
};

export const emptyUsageTotals = (since = 0): UsageTotals => ({
	since,
	conversations: 0,
	voice: [],
	reasoning: [],
	summary: []
});

/** `totals` plus `delta` (a new object). `now` starts the count when it was empty. */
export function addToTotals(totals: UsageTotals, delta: UsageDelta, now: number): UsageTotals {
	const voice = totals.voice.map((v) => ({ ...v }));
	if (delta.voice) {
		const d = delta.voice;
		const same = voice.find((v) => v.model === d.model);
		if (same) {
			same.sessions += 1;
			same.activeSeconds += d.activeSeconds;
			same.standbySeconds += d.standbySeconds;
		} else {
			voice.push({ ...d, sessions: 1 });
		}
	}
	return {
		since: totals.since || now,
		conversations: totals.conversations + (delta.conversations ?? 0),
		voice,
		reasoning: (delta.reasoning ?? []).reduce(addUsage, totals.reasoning),
		summary: (delta.summary ?? []).reduce(addUsage, totals.summary)
	};
}

/** Stored totals from before a field existed, filled in. */
export function withTotalDefaults(stored: Partial<UsageTotals> | undefined): UsageTotals {
	return { ...emptyUsageTotals(), ...stored };
}

/** Summed token usage of one model's Responses calls (docs/gpt-live-protocol.md §9). */
export interface TokenUsage {
	/** The model id the API reported, e.g. `gpt-6-luna`. */
	model: string;
	/** Responses counted. */
	requests: number;
	/** All input tokens, cached ones included. */
	inputTokens: number;
	/** The part of `inputTokens` read from the prompt cache. */
	cachedInputTokens: number;
	/** All output tokens, reasoning ones included. */
	outputTokens: number;
	/** The part of `outputTokens` spent on reasoning. */
	reasoningTokens: number;
	/** Built-in web search calls (`tool_usage.web_search.num_requests`). */
	webSearchCalls: number;
}

/**
 * One utterance of one speaker. Saved repeatedly while it grows (upsert by
 * conversationId + seq), so a dropped connection keeps everything said so far.
 */
export interface TranscriptFragment {
	conversationId: string;
	/** Order within the conversation, from 0. */
	seq: number;
	speaker: Speaker;
	/** Milliseconds since the conversation started. */
	startMs: number;
	endMs: number;
	text: string;
}

export interface Store {
	getSettings(): Promise<Settings>;
	saveSettings(settings: Settings): Promise<void>;
	/** Interface preferences of this browser (#158); the defaults when never saved. */
	getUiPrefs(): Promise<UiPrefs>;
	saveUiPrefs(prefs: UiPrefs): Promise<void>;

	/** Oldest first. Never empty: creates the default project when there is none. */
	listProjects(): Promise<Project[]>;
	getProject(id: string): Promise<Project | undefined>;
	saveProject(project: Project): Promise<void>;
	/** Deletes the project with its conversations, their fragments and its memory. */
	deleteProject(id: string): Promise<void>;

	/** Newest first (ties by id); only the project's when `projectId` is given. */
	listConversations(projectId?: string): Promise<Conversation[]>;
	getConversation(id: string): Promise<Conversation | undefined>;
	saveConversation(conversation: Conversation): Promise<void>;
	/**
	 * Merges `patch` into the stored conversation atomically, so writers of
	 * different fields (session end, stop-hook summary) don't overwrite each
	 * other. Returns the result, or undefined when the conversation is gone.
	 */
	updateConversation(
		id: string,
		patch: Partial<Omit<Conversation, 'id'>>
	): Promise<Conversation | undefined>;
	/** Deletes the conversation and its fragments. */
	deleteConversation(id: string): Promise<void>;

	/** Insert or replace by (conversationId, seq). */
	saveFragment(fragment: TranscriptFragment): Promise<void>;
	/** Ordered by seq. */
	listFragments(conversationId: string): Promise<TranscriptFragment[]>;

	/** Delete everything, settings included. */
	clearAll(): Promise<void>;

	/** The global usage totals (#124); empty when nothing was counted. */
	getUsageTotals(): Promise<UsageTotals>;
	/**
	 * Adds `delta` to the totals in one transaction and returns the result. With
	 * `conversationId`, the addition is skipped when that conversation is already
	 * `usageCounted`, and marks it so otherwise, so a conversation counts once.
	 */
	addUsageTotals(delta: UsageDelta, now: number, conversationId?: string): Promise<UsageTotals>;
	/** Empties the totals and starts a new count at `now`. */
	resetUsageTotals(now: number): Promise<UsageTotals>;
	/** The memory document for `'global'` or a project id; empty when never saved. */
	getMemory(scope: MemoryScope): Promise<Memory>;
	saveMemory(memory: Memory): Promise<void>;
	/**
	 * Read-modify-write of one memory document in a single transaction, so
	 * concurrent writers (save_memory, the stop hook, another tab) can't drop
	 * each other's notes. `update` must be synchronous.
	 */
	updateMemory(scope: MemoryScope, update: (body: string) => string, now: number): Promise<Memory>;

	/** Insert or replace by (conversationId, callId). */
	saveToolCall(call: ToolCall): Promise<void>;
	/** In start order. */
	listToolCalls(conversationId: string): Promise<ToolCall[]>;

	/** Insert or replace by (conversationId, id). */
	saveDraft(draft: IssueDraft): Promise<void>;
	/** In the order they were drafted. */
	listDrafts(conversationId: string): Promise<IssueDraft[]>;

	/** Insert or replace by (conversationId, id). */
	saveIssueCard(card: IssueCard): Promise<void>;
	/** In the order they were shown. */
	listIssueCards(conversationId: string): Promise<IssueCard[]>;
}

/**
 * Deep-copies plain data. Strips Svelte `$state` proxies (IndexedDB can't
 * clone them) and keeps stored records independent of caller objects.
 */
export function toPlain<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

/** Newest first; ties broken by id so every Store orders the same way. */
export function byNewest(a: Conversation, b: Conversation): number {
	return b.startedAt - a.startedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** Drafts in the order they were made (ties by id, numerically: D2 before D10). */
export function byDrafted(a: IssueDraft, b: IssueDraft): number {
	return a.atMs - b.atMs || a.id.localeCompare(b.id, undefined, { numeric: true });
}

/** Issue cards in the order they were shown (ties by id, numerically: I2 before I10). */
export function byShown(a: IssueCard, b: IssueCard): number {
	return a.atMs - b.atMs || a.id.localeCompare(b.id, undefined, { numeric: true });
}

/** Tool calls in start order (ties by id). */
export function byStart(a: ToolCall, b: ToolCall): number {
	return a.startMs - b.startMs || (a.callId < b.callId ? -1 : a.callId > b.callId ? 1 : 0);
}

export class StoreError extends Error {
	override name = 'StoreError';
}

/** Saved settings with missing fields filled in; a blank language (saved before #127) is English. */
export function withDefaults(stored: Partial<Settings> | undefined): Settings {
	const s = { ...DEFAULT_SETTINGS, ...stored };
	if (typeof s.conversationLanguage !== 'string' || !s.conversationLanguage.trim()) {
		s.conversationLanguage = DEFAULT_LANGUAGE;
	}
	return withValidChoices(s);
}

/** A delegation mode or service tier a record holds that isn't one we know falls back to the default (#138). */
export function withValidChoices(s: Settings): Settings {
	return {
		...s,
		delegationMode: DELEGATION_MODES.includes(s.delegationMode)
			? s.delegationMode
			: DEFAULT_SETTINGS.delegationMode,
		serviceTier: s.serviceTier === 'priority' ? 'priority' : DEFAULT_SETTINGS.serviceTier
	};
}
