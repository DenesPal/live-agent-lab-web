// Turns backend events into tool calls (docs/gpt-live-protocol.md §5): runs
// function tools from the registry and sends their results back, and tracks
// hosted MCP calls and built-in web searches, which OpenAI runs. Each call is
// an activity line in the transcript and is stored with the conversation.
import type { BackendEnvelope, JsonObject } from '#lib/live/index.ts';
import { redactText } from '#lib/redact.ts';
import type { JsonValue, Speaker, ToolCall } from '#lib/store/index.ts';
import { DELEGATION_NAME, markArgs, readMark } from '#lib/tools/delegation-mark.ts';
import { REASONING_REPLY_NAME, replyResult } from '#lib/tools/reasoning-reply.ts';
import {
	inputArgs,
	inputLabel,
	USER_INPUT_NAME,
	type SentFile,
	type SentImage
} from '#lib/tools/user-input.ts';
import type { ToolRegistry } from '#lib/tools/registry.ts';
import {
	citedSources,
	WEB_SEARCH_NAME,
	WEB_SOURCES_NAME,
	webSearchArgs,
	webSearchFailed,
	webSearchFailure,
	webSearchLabel,
	webSearchSources
} from '#lib/tools/web-search.ts';

export interface ToolCallDeps {
	conversationId: string;
	registry: ToolRegistry;
	/** Milliseconds since the conversation started. */
	sinceStart(): number;
	/** Returns false when the result couldn't be sent (session gone). */
	sendResult(callId: string, output: JsonValue): boolean;
	save(call: ToolCall): Promise<void>;
	onChange(): void;
	debug?(message: string): void;
	warn?(message: string): void;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const isObject = (v: JsonValue | undefined): v is JsonObject =>
	typeof v === 'object' && v !== null && !Array.isArray(v);

/** Arguments arrive as a JSON string; keep the raw text when it isn't JSON. */
function parseArgs(raw: unknown): { args: JsonValue; ok: boolean } {
	if (raw === undefined || raw === null || raw === '') return { args: {}, ok: true };
	if (typeof raw !== 'string') return { args: raw as JsonValue, ok: true };
	try {
		return { args: JSON.parse(raw) as JsonValue, ok: true };
	} catch {
		return { args: raw, ok: false };
	}
}

/** An item's `error` field as redacted text, or undefined when there is none. */
function errorOf(error: unknown): string | undefined {
	if (error === undefined || error === null || error === '') return undefined;
	const message =
		typeof error === 'string'
			? error
			: (str((error as { message?: unknown }).message) ?? JSON.stringify(error));
	return redactText(message);
}

/**
 * The action as known so far: fields `done` defines (not null or empty) win,
 * fields only `added` had (e.g. a URL) are kept. A different action type
 * replaces the earlier one.
 */
function mergeAction(known: JsonValue, fresh: JsonObject): JsonObject {
	const base = isObject(known) && (!fresh.type || fresh.type === known.type) ? known : {};
	const defined = Object.entries(fresh).filter(([, v]) => v !== null && v !== '');
	return { ...base, ...Object.fromEntries(defined) };
}

const errorText = (e: unknown) => redactText(e instanceof Error ? e.message : String(e));

export class ToolCallTracker {
	private readonly calls = new Map<string, ToolCall>();
	/** Saves run in order per call, so a late "running" write never overwrites "done". */
	private saving = Promise.resolve();
	private readonly pending = new Set<Promise<void>>();
	private inputs = 0;
	/** The newest delegation (#157): the voice's first words are stamped on it. */
	private latest: string | undefined;
	/** Typed input came after the newest delegation: events that name no delegation are not its. */
	private typedSince = false;
	/** The delegation of the event being handled; its calls are stamped with it. */
	private owner: string | undefined;
	/** Delegations with a reply the voice hasn't spoken since. */
	private readonly answering = new Set<string>();
	/** When the user's newest words arrived, until a delegation, typed input or the voice's words take them. */
	private userAtMs: number | undefined;

	constructor(private readonly deps: ToolCallDeps) {}

	/** In start order. */
	list(): ToolCall[] {
		return [...this.calls.values()];
	}

	handle(envelope: BackendEnvelope): void {
		const item = envelope.item;
		if (!item) return;
		this.owner = this.ownerOf(envelope.delegationId);
		const added = envelope.eventType === 'response.output_item.added';
		const done = envelope.eventType === 'response.output_item.done';
		if (item.type === 'function_call' && done) this.runFunction(item);
		else if (item.type === 'mcp_call' && (added || done)) this.trackMcp(item, done);
		else if (item.type === 'mcp_list_tools' && done) this.listedTools(item);
		else if (item.type === 'web_search_call' && (added || done)) this.trackWebSearch(item, done);
		else if (item.type === 'message' && done) {
			this.reply(item);
			this.citations(item);
		}
	}

	/**
	 * Words of either speaker arrived (#157). The user's newest are the closest the app can get
	 * to the end of their speech; the voice's first words after a delegation, and after each
	 * reply, are stamped on the delegation they belong to. The voice's words stamp only what is
	 * missing; late user words update the speech end once per piece.
	 */
	heard(speaker: Speaker, startMs?: number): void {
		const at = this.deps.sinceStart();
		if (speaker === 'user') {
			// The transcript of the words that led to a delegation can arrive after its event
			// (`startMs`, like `offsetMs`, is on the session's timeline): they move that
			// delegation's speech end, and are not the speech of the next one.
			const newest = this.latest ? this.calls.get(`delegation-${this.latest}`) : undefined;
			const known = newest && readMark(newest);
			if (
				newest &&
				known?.offsetMs !== undefined &&
				startMs !== undefined &&
				startMs < known.offsetMs
			) {
				this.update(newest.callId, { args: { ...markArgs(known), speechEndMs: at } });
				return;
			}
			this.userAtMs = at;
			return;
		}
		// The voice already answered those words: they are not the speech of a later delegation.
		this.userAtMs = undefined;
		const stamps = new Map<string, { voiceMs?: number; answerMs?: number }>();
		const first = this.latest;
		const firstCall = first ? this.calls.get(`delegation-${first}`) : undefined;
		if (first && firstCall && readMark(firstCall)?.voiceMs === undefined) {
			stamps.set(first, { voiceMs: at });
		}
		for (const id of this.answering) stamps.set(id, { ...stamps.get(id), answerMs: at });
		this.answering.clear();
		for (const [id, stamp] of stamps) {
			const call = this.calls.get(`delegation-${id}`);
			const known = call && readMark(call);
			if (known) this.update(call.callId, { args: { ...markArgs(known), ...stamp } });
		}
	}

	/**
	 * `session.delegation.created` arrived (#157): the voice model handed work over. Once per
	 * delegation id. Kept as a mark; see `tools/delegation-mark.ts`.
	 */
	recordDelegation(id: string, details: { target?: string; offsetMs?: number } = {}): void {
		const callId = `delegation-${id}`;
		if (this.calls.has(callId)) return;
		const speechEndMs = this.userAtMs;
		this.userAtMs = undefined;
		this.owner = undefined;
		this.add({
			callId,
			name: DELEGATION_NAME,
			kind: 'builtin',
			args: markArgs({ id, ...details, ...(speechEndMs !== undefined && { speechEndMs }) }),
			label: 'Handed to the reasoning model'
		});
		this.update(callId, { status: 'done', endMs: this.deps.sinceStart() });
		this.latest = id;
		this.typedSince = false;
	}

	/** What the user typed or pasted and sent to the model (#117), shown in the work panel. */
	recordUserInput(
		text: string,
		images: readonly SentImage[],
		files: readonly SentFile[] = []
	): void {
		// Typed input starts work that no delegation asked for: events that name no delegation
		// are no longer the newest one's. Its own later events still name it.
		this.typedSince = true;
		this.userAtMs = undefined;
		this.owner = undefined;
		const callId = `user-input-${++this.inputs}`;
		this.add({
			callId,
			name: USER_INPUT_NAME,
			kind: 'function',
			args: inputArgs(text, images, files),
			label: inputLabel(text, images.length, files.length)
		});
		this.update(callId, { status: 'done', endMs: this.deps.sinceStart() });
	}

	/** A step of the mode itself failed (not a tool): one error line, e.g. a refused request (#138). */
	recordFailure(callId: string, label: string, error: string, delegationId?: string): void {
		this.owner = delegationId;
		this.add({ callId, name: 'client.request', kind: 'builtin', args: {}, label });
		this.update(callId, {
			status: 'error',
			error: redactText(error),
			endMs: this.deps.sinceStart()
		});
	}

	/** Function tools running now (their results will start the next response). */
	runningFunctions(): number {
		return this.pending.size;
	}

	/** Waits for running function tools (used before the final save), at most `timeout`. */
	async settled(timeout?: Promise<void>): Promise<void> {
		const all = (async () => {
			while (this.pending.size > 0) await Promise.all([...this.pending]);
		})();
		await (timeout ? Promise.race([all, timeout]) : all);
		await this.saving;
	}

	/** Whether this item starts an activity line (the transcript closes open utterances first). */
	static startsCall(envelope: BackendEnvelope): boolean {
		const type = envelope.item?.type;
		const item = envelope.item;
		const failedList =
			type === 'mcp_list_tools' &&
			envelope.eventType === 'response.output_item.done' &&
			((item?.error ?? null) !== null || !Array.isArray(item?.tools) || item.tools.length === 0);
		const cites =
			type === 'message' &&
			envelope.eventType === 'response.output_item.done' &&
			item !== undefined &&
			citedSources(item) !== null;
		return (
			failedList ||
			cites ||
			(type === 'function_call' && envelope.eventType === 'response.output_item.done') ||
			((type === 'mcp_call' || type === 'web_search_call') &&
				envelope.eventType === 'response.output_item.added')
		);
	}

	/** At session end: calls still running will never report back (or are given up on). */
	endRunning(reason: string, kinds: readonly ToolCall['kind'][] = ['mcp', 'builtin']): void {
		for (const call of this.calls.values()) {
			if (call.status === 'running' && kinds.includes(call.kind)) {
				this.update(call.callId, { status: 'error', error: reason, endMs: this.deps.sinceStart() });
			}
		}
	}

	private runFunction(item: JsonObject) {
		const callId = str(item.call_id);
		const name = str(item.name) ?? '(unnamed)';
		if (!callId) {
			this.deps.warn?.(`function_call without call_id for ${name}`);
			return;
		}
		if (this.calls.has(callId)) return; // the same call delivered twice
		const { args, ok } = parseArgs(item.arguments);
		const tool = this.deps.registry.function(name);
		const label = tool ? tool.label(args) : `Running ${name}…`;
		this.add({ callId, name, kind: 'function', args, label });
		const fail = (message: string) => {
			this.update(callId, { status: 'error', error: message, endMs: this.deps.sinceStart() });
			this.send(callId, { error: message });
		};
		if (!tool) return fail(`Unknown tool: ${name}`);
		if (!ok) return fail('The arguments were not valid JSON.');

		const run = (async () => {
			let result: JsonValue;
			try {
				result = await tool.run(args);
			} catch (e) {
				fail(errorText(e));
				return;
			}
			let doneLabel = label.replace(/…$/, '');
			try {
				doneLabel = tool.doneLabel?.(args, result) ?? doneLabel;
			} catch {
				// keep the default
			}
			this.update(callId, {
				status: 'done',
				result,
				label: doneLabel,
				endMs: this.deps.sinceStart()
			});
			// Exactly one answer per call_id: nothing after run() can send a second one.
			this.send(callId, result);
		})();
		this.pending.add(run);
		void run.finally(() => this.pending.delete(run));
	}

	/** The tools a hosted MCP server offered; a failure or an empty list becomes an error line. */
	private listedTools(item: JsonObject) {
		const server = str(item.server_label) ?? 'mcp';
		const tools = Array.isArray(item.tools) ? item.tools : [];
		const names = tools
			.map((t) => (t && typeof t === 'object' && !Array.isArray(t) ? str(t.name) : undefined))
			.filter((n): n is string => !!n);
		this.deps.debug?.(`MCP tools offered by ${server}: ${names.join(', ') || '(none)'}`);
		const error = errorOf(item.error);
		if (!error && names.length > 0) return;
		// Once per server: every delegated turn may list the tools again.
		const callId = `${server}.list_tools`;
		if (this.calls.has(callId)) return;
		this.add({
			callId,
			name: `${server}.list_tools`,
			kind: 'mcp',
			args: {},
			label: `Connecting to ${server}…`
		});
		this.update(callId, {
			status: 'error',
			error:
				error ??
				`No ${server} tools available (the allowed tool names may not match the server's).`,
			endMs: this.deps.sinceStart()
		});
	}

	private trackMcp(item: JsonObject, done: boolean) {
		const id = str(item.id);
		if (!id) return;
		const name = `${str(item.server_label) ?? 'mcp'}.${str(item.name) ?? '(unnamed)'}`;
		const existing = this.calls.get(id);
		const call =
			existing ??
			this.add({
				callId: id,
				name,
				kind: 'mcp',
				args: parseArgs(item.arguments).args,
				label: `${name}…`
			});
		if (!done || call.status !== 'running') return;
		const message = errorOf(item.error);
		// The arguments may have been empty or partial when the call started (a streamed `added`).
		const args =
			item.arguments === undefined || item.arguments === null || item.arguments === ''
				? {}
				: { args: parseArgs(item.arguments).args };
		if (message) {
			this.update(id, {
				...args,
				status: 'error',
				error: message,
				endMs: this.deps.sinceStart()
			});
		} else {
			this.update(id, {
				...args,
				status: 'done',
				result: item.output ?? null,
				label: name,
				endMs: this.deps.sinceStart()
			});
		}
	}

	/** A built-in web search or page read (OpenAI runs it; nothing is sent back). */
	private trackWebSearch(item: JsonObject, done: boolean) {
		const id = str(item.id);
		if (!id) return;
		const call =
			this.calls.get(id) ??
			this.add({
				callId: id,
				name: WEB_SEARCH_NAME,
				kind: 'builtin',
				args: webSearchArgs(item),
				label: webSearchLabel(item, false)
			});
		if (!done || call.status !== 'running') return;
		// The action (query, URL) may arrive with `added`, with `done`, or both: keep what's known.
		const args = mergeAction(call.args, webSearchArgs(item));
		const merged: JsonObject = { ...item, action: args };
		const endMs = this.deps.sinceStart();
		const message = errorOf(item.error);
		if (message || webSearchFailed(item)) {
			this.update(id, {
				args,
				endMs,
				status: 'error',
				label: webSearchLabel(merged, false),
				error: message ?? webSearchFailure(merged)
			});
		} else {
			this.update(id, {
				args,
				endMs,
				status: 'done',
				label: webSearchLabel(merged, true),
				result: webSearchSources(item)
			});
		}
	}

	/** The reasoning model's answer, for the work panel (#107). */
	private reply(item: JsonObject) {
		const result = replyResult(item);
		const id = str(item.id);
		if (result === null || !id) return;
		const callId = `${id}.reply`;
		if (this.calls.has(callId)) return;
		this.add({
			callId,
			name: REASONING_REPLY_NAME,
			kind: 'builtin',
			args: {},
			label: 'Reasoning model replied'
		});
		this.update(callId, { status: 'done', result, endMs: this.deps.sinceStart() });
		// The voice's next words after this reply are the answer being spoken (#157).
		const owner = this.calls.get(callId)?.delegationId;
		if (owner) this.answering.add(owner);
	}

	/** A backend answer that cites web pages: a "Sources" line with links. */
	private citations(item: JsonObject) {
		const sources = citedSources(item);
		const id = str(item.id);
		if (sources === null || !id) return;
		const callId = `${id}.sources`;
		if (this.calls.has(callId)) return;
		this.add({ callId, name: WEB_SOURCES_NAME, kind: 'builtin', args: {}, label: 'Sources' });
		this.update(callId, { status: 'done', result: sources, endMs: this.deps.sinceStart() });
	}

	/**
	 * The delegation an event belongs to: the one it names, else (when it names none, as the
	 * Responses API's later rounds might) the newest, unless typed input came after it.
	 */
	private ownerOf(named: string | null | undefined): string | undefined {
		if (named === null) return undefined;
		return named ?? (this.typedSince ? undefined : this.latest);
	}

	private add(fields: Pick<ToolCall, 'callId' | 'name' | 'kind' | 'args' | 'label'>): ToolCall {
		const call: ToolCall = {
			conversationId: this.deps.conversationId,
			status: 'running',
			startMs: this.deps.sinceStart(),
			...(this.owner && { delegationId: this.owner }),
			...fields
		};
		this.calls.set(call.callId, call);
		this.persist(call);
		return call;
	}

	/** Calls are replaced, never mutated: snapshots hold on to them. */
	private update(callId: string, patch: Partial<ToolCall>) {
		const current = this.calls.get(callId);
		if (!current) return;
		const next = { ...current, ...patch };
		this.calls.set(callId, next);
		this.persist(next);
	}

	private persist(call: ToolCall) {
		this.saving = this.saving
			.then(() => this.deps.save(call))
			.catch((e: unknown) => this.deps.warn?.(`could not save tool call: ${String(e)}`));
		this.deps.onChange();
	}

	private send(callId: string, output: JsonValue) {
		if (!this.deps.sendResult(callId, output)) {
			this.deps.warn?.(`result for ${callId} not sent: the session has ended`);
		}
	}
}
