// Entity types and the Store interface (docs/architecture.md §5).
// All persistence goes through `Store`; components never touch IndexedDB.

/** Any JSON value. Used for API payloads we keep but don't interpret (usage). */
export type JsonValue =
	string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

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
	/** Conversation language; empty means the model decides. */
	conversationLanguage: string;
	globalInstructions: string;
	/** API base URL, so a session endpoint can replace api.openai.com later. */
	apiBase: string;
	/** Offer OpenAI's built-in `web_search` tool to the reasoning model (#52). */
	webSearch: boolean;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
	openaiKey: '',
	githubToken: '',
	voiceModel: 'gpt-live-1.1',
	reasoningModel: 'gpt-6-luna',
	summaryModel: 'gpt-6-luna',
	voice: '',
	uiLanguage: 'en',
	conversationLanguage: '',
	globalInstructions: '',
	apiBase: 'https://api.openai.com',
	webSearch: true
});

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
	instructions: string;
	/** Overrides the global default when set. */
	reasoningModel?: string;
	/** Overrides the global default when set. */
	conversationLanguage?: string;
	/** Turns web search on or off for this project; unset uses the global setting. */
	webSearch?: boolean;
	createdAt: number;
}

/** Created on first run and for M1 conversations, which had no project. */
export const DEFAULT_PROJECT_ID = 'default';

export function defaultProject(createdAt = 0): Project {
	return {
		id: DEFAULT_PROJECT_ID,
		name: 'General',
		repos: [],
		instructions: '',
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

export function withDefaults(stored: Partial<Settings> | undefined): Settings {
	return { ...DEFAULT_SETTINGS, ...stored };
}
