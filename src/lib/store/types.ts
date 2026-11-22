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
	apiBase: 'https://api.openai.com'
});

export type Speaker = 'user' | 'assistant';

export interface Conversation {
	id: string;
	/** Set from M2 (projects); undefined for M1 conversations. */
	projectId?: string;
	/** Epoch milliseconds. */
	startedAt: number;
	endedAt?: number;
	/** Why the session ended: 'stopped', 'dropped', 'error', … */
	endReason?: string;
	/** Short label for the sidebar, from the first user words. */
	title?: string;
	/** Error message when the session failed. */
	error?: string;
	summary?: string;
	/** Usage as reported by the API (`session.closed`), kept verbatim. */
	usage?: JsonValue;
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

	/** Newest first (ties by id). */
	listConversations(): Promise<Conversation[]>;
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

	// TODO(M2 #11): projects — listProjects, saveProject, deleteProject.
	// TODO(M2 #12): memory — getMemory(scope), saveMemory.
	// TODO(M2 #14): tool calls stored with the conversation.
	// TODO(M3 #17): issue drafts.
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

export class StoreError extends Error {
	override name = 'StoreError';
}

export function withDefaults(stored: Partial<Settings> | undefined): Settings {
	return { ...DEFAULT_SETTINGS, ...stored };
}
