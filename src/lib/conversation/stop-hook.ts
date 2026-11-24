// The stop hook (#15): after a conversation ends with a transcript, one
// Responses API call writes a summary and the new memory documents, which are
// applied automatically (docs/architecture.md §6).
import { hasUserInput } from '#lib/tools/user-input.ts';
import { apiErrorMessage } from '#lib/live/index.ts';
import { mergeMemory } from '#lib/memory.ts';
import {
	SUMMARY_INSTRUCTIONS,
	SUMMARY_SCHEMA,
	summaryInput,
	transcriptText
} from '#lib/prompts/summary.ts';
import { redactText } from '#lib/redact.ts';
import { addUsage, responseUsage } from '#lib/usage.ts';
import {
	GLOBAL_MEMORY,
	type MemoryScope,
	type Project,
	type Store,
	type TranscriptFragment
} from '#lib/store/index.ts';

/** Longest transcript sent, in characters (head and tail are kept). */
export const TRANSCRIPT_LIMIT = 200_000;

function capTranscript(text: string): string {
	if (text.length <= TRANSCRIPT_LIMIT) return text;
	const half = Math.floor(TRANSCRIPT_LIMIT / 2);
	return `${text.slice(0, half)}\n[… middle of a long conversation left out …]\n${text.slice(-half)}`;
}

export interface StopHookDeps {
	store: Store;
	fetch: typeof fetch;
	apiBase: string;
	apiKey: string;
	model: string;
	/**
	 * Replaces a memory document atomically. `update` gets the current body.
	 * The app passes the shared memory state, so an open memory view updates.
	 */
	updateMemory(scope: MemoryScope, update: (current: string) => string): Promise<unknown>;
	signal?: AbortSignal;
}

export interface StopHookResult {
	summary: string;
	/** The cleaned short title, or '' when none came back (the old title stays). */
	title: string;
	projectMemoryChanged: boolean;
	globalMemoryChanged: boolean;
}

export interface SummaryOutput {
	summary: string;
	title: string;
	project_memory: string;
	global_memory_changed: boolean;
	global_memory: string;
}

export class StopHookError extends Error {
	override name = 'StopHookError';
	/**
	 * The problem lies with the connection, the key or the service, not with
	 * this conversation, so a later try can work.
	 */
	readonly retryable: boolean;
	constructor(message: string, options: { retryable?: boolean } = {}) {
		super(message);
		this.retryable = options.retryable ?? false;
	}
}

/** Error codes that are about this request's input, so trying the same conversation again won't help. */
const INPUT_ERRORS = new Set(['context_length_exceeded', 'string_above_max_length']);

/**
 * HTTP errors that say nothing about the conversation itself: key, model or
 * setting problems, limits, outages. A 400 usually means a setting (a model
 * without structured output), so only a too-long input counts as the
 * conversation's own problem.
 */
export function retryableHttpError(status: number, code?: string): boolean {
	return status !== 413 && !(code !== undefined && INPUT_ERRORS.has(code));
}

/** The output text of a Responses API reply (`output_text`, or the message content parts). */
export function responseText(json: unknown): string {
	if (!json || typeof json !== 'object') return '';
	const r = json as { output_text?: unknown; output?: unknown };
	if (typeof r.output_text === 'string') return r.output_text;
	const output = Array.isArray(r.output) ? (r.output as unknown[]) : [];
	return output
		.flatMap((o) => {
			const content = (o as { content?: unknown }).content;
			return Array.isArray(content) ? (content as unknown[]) : [];
		})
		.map((c) => {
			const part = c as { type?: unknown; text?: unknown };
			return part.type !== 'refusal' && typeof part.text === 'string' ? part.text : '';
		})
		.filter(Boolean)
		.join('');
}

/** Explains a reply without usable output: incomplete or refused. */
export function replyProblem(json: unknown): string | undefined {
	if (!json || typeof json !== 'object') return undefined;
	const r = json as {
		status?: unknown;
		incomplete_details?: { reason?: unknown };
		output?: unknown;
	};
	if (r.status === 'incomplete') {
		const reason =
			typeof r.incomplete_details?.reason === 'string' ? r.incomplete_details.reason : 'unknown';
		return `The summary was cut short (${reason}).`;
	}
	const output = Array.isArray(r.output) ? (r.output as unknown[]) : [];
	for (const o of output) {
		const content = (o as { content?: unknown }).content;
		for (const c of Array.isArray(content) ? (content as unknown[]) : []) {
			const part = c as { type?: unknown; refusal?: unknown; text?: unknown };
			if (part.type === 'refusal') {
				const why =
					typeof part.refusal === 'string'
						? part.refusal
						: typeof part.text === 'string'
							? part.text
							: '';
				return `The model refused to summarise${why ? `: ${redactText(why)}` : '.'}`;
			}
		}
	}
	return undefined;
}

/** Words that mean "remember this for every project" (English and Hungarian). */
export const GLOBAL_REQUEST =
	/\b(global(ly)?|every project|all (my )?projects|in general|globális(an)?|minden projekt\w*|általános(an)?)\b/i;

/** The user (not the assistant or relayed text) asked for a global memory change. */
export function userAskedGlobal(fragments: readonly TranscriptFragment[]): boolean {
	return fragments.some((f) => f.speaker === 'user' && GLOBAL_REQUEST.test(f.text));
}

/**
 * A rewrite that drops most of a document is far more likely a mistake (or
 * injected text) than a request. Empty replies and ones that keep under half
 * of a document of 4+ lines are refused.
 */
export function plausibleRewrite(base: string, proposed: string): boolean {
	const before = lines(base);
	const after = new Set(lines(proposed));
	if (before.length === 0) return true;
	if (after.size === 0) return false;
	if (before.length < 4) return true;
	const kept = before.filter((l) => after.has(l)).length;
	return kept * 2 >= before.length;
}

export function parseSummary(text: string): SummaryOutput {
	let json: unknown;
	try {
		json = JSON.parse(text);
	} catch {
		throw new StopHookError('The summary was not valid JSON.');
	}
	if (!json || typeof json !== 'object') {
		throw new StopHookError('The summary did not match the expected shape.');
	}
	const o = json as Partial<Record<keyof SummaryOutput, unknown>>;
	if (
		typeof o.summary !== 'string' ||
		typeof o.project_memory !== 'string' ||
		typeof o.global_memory_changed !== 'boolean' ||
		typeof o.global_memory !== 'string'
	) {
		throw new StopHookError('The summary did not match the expected shape.');
	}
	// The title is cosmetic: an endpoint that ignores `strict` mustn't cost the summary and memory.
	return { ...(o as SummaryOutput), title: typeof o.title === 'string' ? o.title : '' };
}

/** Longest title kept, in characters; the prompt asks for 3-5 words. */
export const TITLE_LIMIT = 60;

/** Quotes and markdown emphasis that can wrap a title. */
const WRAPPERS = /^["'“”‘’„«»`*\s]+|["'“”‘’„«»`*\s]+$/g;

/**
 * The model's title as one plain line for the sidebar: control and invisible
 * characters removed, whitespace collapsed, a markdown heading marker,
 * wrapping quotes and final periods dropped, capped at TITLE_LIMIT
 * characters. '' when nothing usable is left.
 */
export function cleanTitle(text: string): string {
	let t = text
		.replace(/[\p{Cc}\p{Cf}]/gu, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/^#+\s+/, '');
	// Repeat: `"Launch date".` needs the period, then the quote, removed.
	for (let before = ''; before !== t;) {
		before = t;
		t = t
			.replace(WRAPPERS, '')
			.replace(/[.…]+$/, '')
			.trim();
	}
	const chars = Array.from(t);
	if (chars.length > TITLE_LIMIT)
		t = `${chars
			.slice(0, TITLE_LIMIT - 1)
			.join('')
			.trimEnd()}…`;
	return t;
}

const lines = (text: string) =>
	text
		.split('\n')
		.map((l) => l.trimEnd())
		.filter((l) => l.trim());

const normalize = (text: string) => lines(text).join('\n');

/**
 * Adds a summary reply's token usage to the conversation, for the cost
 * estimate (#88). Only the stop hook writes `summaryUsage`, one run at a time
 * per conversation, so read-then-patch is safe. Best effort: the cost is
 * informational and must not fail the summary. Also adds it to the global
 * usage totals (#124).
 */
async function recordSummaryUsage(
	store: Store,
	conversationId: string,
	reply: unknown,
	model: string
): Promise<void> {
	const used = responseUsage(reply, model);
	if (!used) return;
	try {
		// Spent whether or not the conversation still exists, so the global total (#124) takes it first.
		await store.addUsageTotals({ summary: [used] }, Date.now()).catch(() => undefined);
		const current = await store.getConversation(conversationId);
		if (!current) return;
		await store.updateConversation(conversationId, {
			summaryUsage: addUsage(current.summaryUsage, used)
		});
	} catch {
		// Leave the cost without this call rather than lose the summary.
	}
}

export async function runStopHook(
	deps: StopHookDeps,
	conversationId: string,
	project: Project
): Promise<StopHookResult> {
	const { store } = deps;
	const [fragments, toolCalls, globalDoc, projectDoc] = await Promise.all([
		store.listFragments(conversationId),
		store.listToolCalls(conversationId),
		store.getMemory(GLOBAL_MEMORY),
		store.getMemory(project.id)
	]);
	// Something typed or pasted counts too (#117): it is in the transcript as a "User (typed)" line.
	if (fragments.length === 0 && !hasUserInput(toolCalls)) {
		throw new StopHookError('Nothing to summarise.');
	}

	let response: Response;
	try {
		response = await deps.fetch(`${deps.apiBase}/v1/responses`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${deps.apiKey}` },
			body: JSON.stringify({
				model: deps.model,
				// Not read back (no previous_response_id); see architecture.md (#79).
				store: false,
				instructions: SUMMARY_INSTRUCTIONS,
				input: summaryInput({
					projectName: project.name,
					transcript: capTranscript(transcriptText(fragments, toolCalls)),
					globalMemory: globalDoc.body,
					projectMemory: projectDoc.body
				}),
				text: {
					format: {
						type: 'json_schema',
						name: 'conversation_summary',
						schema: SUMMARY_SCHEMA,
						strict: true
					}
				}
			}),
			signal: deps.signal
		});
	} catch (e) {
		throw new StopHookError(
			`Could not reach ${deps.apiBase}: ${redactText(e instanceof Error ? e.message : String(e))}`,
			{ retryable: true }
		);
	}
	const body = await response.text();
	if (!response.ok) {
		const { message, code } = apiErrorMessage(response.status, body);
		throw new StopHookError(message, { retryable: retryableHttpError(response.status, code) });
	}
	let json: unknown;
	try {
		json = JSON.parse(body);
	} catch {
		throw new StopHookError('The Responses API returned something other than JSON.');
	}
	// Billed even when the reply turns out unusable, so count it first (#88).
	await recordSummaryUsage(store, conversationId, json, deps.model);
	const problem = replyProblem(json);
	if (problem) throw new StopHookError(problem);
	const out = parseSummary(responseText(json));

	// Deleted meanwhile (Clear all data, project deleted, the user moved on): write nothing.
	const gone = async () =>
		deps.signal?.aborted === true ||
		!(await store.getConversation(conversationId)) ||
		!(await store.getProject(project.id));
	if (await gone()) throw new StopHookError('The conversation was deleted; nothing was saved.');

	const summary = out.summary.trim();
	// Without a usable title the first-words title (or the date) stays.
	const title = cleanTitle(out.title);
	if (summary || title) {
		await store.updateConversation(conversationId, {
			...(summary ? { summary } : {}),
			...(title ? { title } : {})
		});
	}

	let projectMemoryChanged = false;
	if (normalize(out.project_memory) !== normalize(projectDoc.body) && !(await gone())) {
		if (plausibleRewrite(projectDoc.body, out.project_memory)) {
			await deps.updateMemory(project.id, (current) => {
				const merged = mergeMemory(projectDoc.body, current, out.project_memory);
				// Edits meanwhile plus the rewrite's deletions must not add up to emptying it.
				if (!merged.trim() && current.trim()) return current;
				projectMemoryChanged = merged.trimEnd() !== current.trimEnd();
				return merged;
			});
		}
	}
	let globalMemoryChanged = false;
	// Global memory reaches every project: change it only when the user's own words asked.
	if (
		out.global_memory_changed &&
		userAskedGlobal(fragments) &&
		normalize(out.global_memory) !== normalize(globalDoc.body) &&
		!(await gone())
	) {
		if (plausibleRewrite(globalDoc.body, out.global_memory)) {
			await deps.updateMemory(GLOBAL_MEMORY, (current) => {
				const merged = mergeMemory(globalDoc.body, current, out.global_memory);
				// Edits meanwhile plus the rewrite's deletions must not add up to emptying it.
				if (!merged.trim() && current.trim()) return current;
				globalMemoryChanged = merged.trimEnd() !== current.trimEnd();
				return merged;
			});
		}
	}
	return { summary, title, projectMemoryChanged, globalMemoryChanged };
}
