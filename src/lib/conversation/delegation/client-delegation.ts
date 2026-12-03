// Client delegation (#138): GPT-Live hands a request to the app instead of calling the Responses
// API itself (docs/gpt-live-protocol.md §11). The app keeps the transcript, builds the reasoning
// model's request from it, runs the tool loop with `POST /v1/responses`, shows the full answer
// in the work panel and gives the voice model a short, speakable result.
//
// The loop feeds what it gets back through `deps.deliver` as the events Responses delegation
// receives from the session (`response.output_item.done` …), so activity lines, draft and issue
// cards, usage and the goodbye work as they do there, and the function tools run in
// `ToolCallTracker` like before.
import type {
	BackendEnvelope,
	JsonObject,
	JsonValue,
	LiveEvent,
	LiveSessionConfig,
	SendMessageResult,
	UserMessage
} from '#lib/live/index.ts';
import { userMessageEvents } from '#lib/live/user-input.ts';
import { assembleSessionConfig, backendPrompt, type PromptContext } from '#lib/prompts/assemble.ts';
import {
	CLIENT_PROMPTS,
	FAILED_SPOKEN,
	MERGED_NOTE,
	MORE_ON_SCREEN,
	NO_ANSWER_SPOKEN,
	WINDOW_EMPTY
} from '#lib/prompts/client-delegation.ts';
import { redactText } from '#lib/redact.ts';
import type { TokenUsage, ToolCall } from '#lib/store/index.ts';
import { replyResult } from '#lib/tools/reasoning-reply.ts';
import type { SentFile, SentImage } from '#lib/tools/user-input.ts';
import { ToolCallTracker } from '../tool-calls';
import type { DelegationDeps, DelegationMode } from './mode';
import {
	BackendError,
	outputItems,
	responseFailure,
	streamResponse,
	type ResponsesTransport
} from './responses-api';
import { clipBytes, speakableLead } from './speakable';
import { TimedTranscript } from './transcript-window';
import { UsageCounter } from './usage-counter';

/** Most requests in one run: the model's tool rounds, so a loop that never ends is cut off. */
export const MAX_ROUNDS = 12;
/**
 * The delegation event can arrive before the transcript of the user's last words does. The
 * request waits until the user's speech reaches within `SLACK` of the event's offset, or nothing
 * new has come for `QUIET`, and for `MAX` at the longest. ❓ Not measured against the live API.
 */
export const SETTLE = { slackMs: 1000, quietMs: 300, maxMs: 1500, stepMs: 100 };

/** Most characters of an error shown to the voice model. */
const REASON_LIMIT = 300;

const WEB_SEARCH_SOURCES = 'web_search_call.action.sources';

/** Item types delivered per event while the response streams (what OpenAI runs itself). */
const LIVE_ITEMS = {
	'response.output_item.added': ['mcp_call', 'web_search_call'],
	'response.output_item.done': ['mcp_call', 'web_search_call', 'mcp_list_tools']
};
/** Item types delivered per event when the response is whole: the above, the function calls and the answer. */
const FINAL_ITEMS = {
	'response.output_item.added': LIVE_ITEMS['response.output_item.added'],
	'response.output_item.done': [
		...LIVE_ITEMS['response.output_item.done'],
		'function_call',
		'message'
	]
};
const STREAM_STOPPED = 'The reply stopped before the call finished.';

const isObject = (v: unknown): v is JsonObject =>
	typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const errorText = (e: unknown) => redactText(e instanceof Error ? e.message : String(e));

export class ClientDelegation implements DelegationMode {
	private readonly tracker: ToolCallTracker;
	private readonly usage: UsageCounter;
	private readonly transcript = new TimedTranscript();
	private readonly abort = new AbortController();
	private ended = false;

	private instructions = '';
	private tools: JsonObject[] = [];

	/** The last response that ended a run with an answer: the next run continues from it. */
	private chain: string | undefined;
	/** Newest transcript delta the backend has seen (the last answered run's window). */
	private seenSeq = -1;
	/** Typed input of a failed run, sent with the next one: the failed request never reached the chain. */
	private carried: JsonObject[] = [];
	/**
	 * A run that failed after tool work: the response to continue from and the input that hasn't
	 * reached the chain yet (the tool results, and what the run was asked). The next run resumes
	 * there, so the work already done isn't asked for again.
	 */
	private resume: { previous: string; input: JsonObject[] } | undefined;

	/** Typed input and requests waiting for the next run. */
	private pendingItems: JsonObject[] = [];
	private pendingDelegations: string[] = [];
	private requestAtMs: number | undefined;
	private readonly seenDelegations = new Set<string>();
	private running: Promise<void> | undefined;
	/** The delegation the running request answers; null for typed input, which has none (#157). */
	private runTarget: string | null = null;
	private runs = 0;
	/** Function calls of the run, by call id, waiting for their results. */
	private readonly results = new Map<string, (output: JsonValue) => void>();

	constructor(private readonly deps: DelegationDeps) {
		this.usage = new UsageCounter(deps.reasoningModel, () => deps.onUsage());
		this.tracker = new ToolCallTracker({
			conversationId: deps.conversationId,
			registry: deps.registry,
			sinceStart: () => deps.sinceStart(),
			// The loop is waiting for it, not the session: see `waitForResult`.
			sendResult: (callId, output) => {
				const resolve = this.results.get(callId);
				if (!resolve || this.ended) return false;
				this.results.delete(callId);
				resolve(output);
				deps.resultSent();
				return true;
			},
			save: (call) => deps.saveToolCall(call),
			onChange: () => deps.onChange(),
			debug: (m) => deps.debug?.(m),
			warn: (m) => deps.warn?.(m)
		});
	}

	sessionConfig(ctx: PromptContext): LiveSessionConfig {
		// Fixed for the session, as in Responses delegation: memory saved later is in the chat history.
		this.instructions = backendPrompt(ctx, CLIENT_PROMPTS);
		this.tools = ctx.tools.map((t) => t.definition);
		return assembleSessionConfig(ctx, CLIENT_PROMPTS);
	}

	startsActivity(envelope: BackendEnvelope): boolean {
		return ToolCallTracker.startsCall(envelope);
	}

	handleBackendEvent(envelope: BackendEnvelope): void {
		this.tracker.handle(envelope);
		this.usage.count(envelope.eventType, envelope.event);
	}

	handleSessionEvent(event: LiveEvent): void {
		if (event.type === 'transcriptDelta') {
			this.tracker.heard(event.speaker, event.startMs);
			this.transcript.add(event.speaker, event.text, event.startMs, event.endMs);
		} else if (event.type === 'delegation') {
			if (event.target && event.target !== 'client') return;
			if (this.seenDelegations.has(event.id)) return;
			this.seenDelegations.add(event.id);
			this.tracker.recordDelegation(event.id, {
				target: event.target,
				offsetMs: event.offsetMs
			});
			this.pendingDelegations.push(event.id);
			this.requestAtMs = event.offsetMs ?? this.requestAtMs;
			this.schedule();
		}
	}

	sessionError(): void {
		// Nothing waits on the session's own responses in this mode.
	}

	sessionEnded(): void {
		this.ended = true;
		this.abort.abort();
		// Unblock a loop waiting for a tool: it stops at its next step.
		for (const resolve of this.results.values()) resolve({ error: 'The session ended.' });
		this.results.clear();
	}

	sendUserInput(message: UserMessage): SendMessageResult {
		if (!this.deps.liveSession()) return { ok: false, reason: 'closed' };
		// No data channel in the way: one item holds all of it.
		const built = userMessageEvents(message, Number.MAX_SAFE_INTEGER);
		if (!built.ok) {
			const empty = !message.text.trim() && message.images.length === 0 && !message.files?.length;
			return { ok: false, reason: empty ? 'empty' : 'too_large' };
		}
		for (const event of built.events) {
			if (isObject(event.item)) this.pendingItems.push(event.item);
		}
		this.schedule();
		return { ok: true };
	}

	recordUserInput(text: string, images: readonly SentImage[], files: readonly SentFile[]): void {
		this.tracker.recordUserInput(text, images, files);
	}

	toolCalls(): ToolCall[] {
		return this.tracker.list();
	}

	backendUsage(): TokenUsage[] {
		return this.usage.list();
	}

	async settle(timeout: Promise<void>): Promise<void> {
		// The loop was cut off by sessionEnded; local tools it started get until `timeout`.
		this.tracker.endRunning('The session ended before the call finished.');
		if (this.running) await Promise.race([this.running, timeout]);
		await this.tracker.settled(timeout);
		this.tracker.endRunning('The call did not finish before the session ended.', ['function']);
	}

	/** Starts the next run when none is going: one at a time, so the chain stays in order. */
	private schedule(): void {
		if (this.running || this.ended) return;
		if (this.pendingDelegations.length === 0 && this.pendingItems.length === 0) return;
		this.running = this.run()
			.catch((e: unknown) => this.deps.warn?.(`client delegation failed: ${errorText(e)}`))
			.finally(() => {
				this.running = undefined;
				this.schedule();
			});
	}

	private async run(): Promise<void> {
		const ids = this.pendingDelegations.splice(0);
		const items = [...this.carried.splice(0), ...this.pendingItems.splice(0)];
		const requestAtMs = this.requestAtMs;
		this.requestAtMs = undefined;
		// Typed input answers without a delegation of its own: general session context.
		const target = ids.at(-1) ?? null;
		this.runTarget = target;
		// Requests that came in together are answered once, for the newest.
		for (const id of ids.slice(0, -1)) this.tell('thinking', id, MERGED_NOTE);
		const run = ++this.runs;
		try {
			if (ids.length > 0) await this.settleTranscript(requestAtMs);
			if (this.ended) return;
			const answer = await this.loop(run, items, requestAtMs);
			if (this.ended) return;
			this.tell('commentary', target, this.spoken(answer));
		} catch (e) {
			if (this.ended) return;
			// A run that got as far as tool work resumes from there; else its typed input goes along next time.
			this.carried = this.resume ? [] : items;
			const reason = (e instanceof BackendError ? e.message : errorText(e)).slice(0, REASON_LIMIT);
			this.tracker.recordFailure(
				`client-request-${run}`,
				'Reasoning model request failed',
				reason,
				target ?? undefined
			);
			this.tell('commentary', target, clipBytes(FAILED_SPOKEN(reason)));
		}
	}

	/** Waits for the transcript of the user's last words, which can trail the delegation event. */
	private async settleTranscript(requestAtMs: number | undefined): Promise<void> {
		if (requestAtMs === undefined) return;
		let waited = 0;
		let quiet = 0;
		let seen = this.transcript.count;
		for (;;) {
			const userEnd = this.transcript.lastEnd('user');
			if (userEnd !== undefined && userEnd >= requestAtMs - SETTLE.slackMs) return;
			if (quiet >= SETTLE.quietMs || waited >= SETTLE.maxMs) return;
			await this.deps.sleep(SETTLE.stepMs);
			if (this.ended) return;
			waited += SETTLE.stepMs;
			if (this.transcript.count === seen) quiet += SETTLE.stepMs;
			else {
				quiet = 0;
				seen = this.transcript.count;
			}
		}
	}

	/** The tool loop of one run. Returns the answer's text ('' when it had none). */
	private async loop(
		run: number,
		typed: JsonObject[],
		requestAtMs: number | undefined
	): Promise<string> {
		const transport: ResponsesTransport = {
			fetch: this.deps.fetch,
			apiBase: this.deps.settings.apiBase,
			apiKey: this.deps.settings.openaiKey,
			signal: this.abort.signal
		};
		const firstInput = (afterSeq: number) => {
			const window = this.transcript.window({ afterSeq, requestAtMs });
			const text = window.text ?? (typed.length === 0 ? WINDOW_EMPTY : undefined);
			const input: JsonObject[] = text
				? [{ type: 'message', role: 'user', content: [{ type: 'input_text', text }] }]
				: [];
			return { input: [...input, ...typed], through: window.throughSeq };
		};

		const resumed = this.resume;
		this.resume = undefined;
		let first = firstInput(this.seenSeq);
		let input = resumed ? [...resumed.input, ...first.input] : first.input;
		let previous = resumed?.previous ?? this.chain;
		let round = 1;
		try {
			for (; round <= MAX_ROUNDS; round++) {
				let response: JsonObject;
				// Items shown while the response streamed, so its end doesn't deliver them again.
				const live = new Set<string>();
				this.deliver('response.created', { response: { status: 'in_progress' } });
				try {
					response = await streamResponse(transport, this.body(input, previous), (event) =>
						this.deliverLive(event, live)
					);
				} catch (e) {
					// Calls that started in the stream will not report back.
					if (!this.ended) this.tracker.endRunning(STREAM_STOPPED);
					// The stored chain is gone (expired, or another project's key): start over from the transcript.
					if (round === 1 && previous && e instanceof BackendError && lostChain(e)) {
						this.chain = undefined;
						this.seenSeq = -1;
						first = firstInput(-1);
						input = first.input;
						previous = undefined;
						round--;
						continue;
					}
					throw e;
				}
				const failure = responseFailure(response);
				if (failure) {
					// Only its usage: a failed response's function calls must not run.
					this.deliver('response.failed', { response });
					this.tracker.endRunning(failure);
					throw new BackendError(failure);
				}
				const calls = this.deliverOutput(response, live);
				// A line started in the stream that the whole response never finished.
				this.tracker.endRunning(STREAM_STOPPED);
				if (calls.length === 0) {
					// The run ended with an answer: the next one continues from here and sends only newer speech.
					this.chain = str(response.id) ?? this.chain;
					this.seenSeq = Math.max(this.seenSeq, first.through);
					return answerText(response);
				}
				previous = str(response.id);
				if (!previous) throw new BackendError('The reply had no id to continue from.');
				input = await Promise.all(calls.map((c) => c.result));
				if (this.ended) throw new BackendError('The session ended.');
			}
			throw new BackendError(
				`The model kept calling tools for ${MAX_ROUNDS} rounds, so it was stopped.`
			);
		} catch (e) {
			// Tools may have run since the chain's last answer: keep their results for the next run.
			if (!this.ended && previous && (round > 1 || resumed)) {
				this.resume = { previous, input };
				this.seenSeq = Math.max(this.seenSeq, first.through);
			}
			throw e;
		}
	}

	/** The request body: stable parts first, so the prompt cache can reuse them. */
	private body(input: JsonObject[], previous: string | undefined): JsonObject {
		const { reasoningModel, serviceTier } = this.deps.settings;
		const body: JsonObject = {
			model: reasoningModel,
			instructions: this.instructions,
			input
		};
		if (this.tools.length > 0) {
			body.tools = this.tools;
			body.tool_choice = 'auto';
			body.parallel_tool_calls = false;
		}
		// Chained and stored, so the model keeps its own earlier tool calls and answers (architecture §2).
		body.store = true;
		if (previous) body.previous_response_id = previous;
		if (serviceTier) body.service_tier = serviceTier;
		if (this.tools.some((t) => t.type === 'web_search')) body.include = [WEB_SEARCH_SOURCES];
		return body;
	}

	/**
	 * Shows what OpenAI runs itself (hosted MCP calls, web searches and the tool lists) as the
	 * stream brings it, so the work panel has the line while the call is running (#156). Function
	 * calls and the answer wait for the end of the response: a failed response's calls must not
	 * run, and the tracker records timings from when an item is delivered.
	 */
	private deliverLive(event: JsonObject, live: Set<string>): void {
		const type = str(event.type);
		const item = event.item;
		if (
			!isObject(item) ||
			(type !== 'response.output_item.added' && type !== 'response.output_item.done')
		)
			return;
		const id = str(item.id);
		if (!id || !LIVE_ITEMS[type].includes(str(item.type) ?? '')) return;
		// ❓ Whether the streamed item carries `action.sources` isn't checked against the API: a
		// finished search without them waits for the whole response, which has them.
		if (type === 'response.output_item.done' && item.type === 'web_search_call') {
			const action = item.action;
			if (isObject(action) && action.type === 'search' && !Array.isArray(action.sources)) return;
		}
		live.add(`${type}:${id}`);
		this.deliver(type, { item }, item);
	}

	/**
	 * Hands a finished response to `deliver` as the events Responses delegation gets: its items
	 * (but those already shown live), then its completion (with usage). Returns the function
	 * calls, each with the promise of its result, registered before anything is delivered since
	 * a refused call answers at once.
	 */
	private deliverOutput(
		response: JsonObject,
		live: ReadonlySet<string>
	): { result: Promise<JsonObject> }[] {
		const items = outputItems(response);
		const callIds = items
			.filter((i) => i.type === 'function_call')
			.map((i) => str(i.call_id) ?? '');
		if (callIds.some((id) => !id)) throw new BackendError('A function call had no call_id.');
		const calls = callIds.map((callId) => ({ result: this.waitForResult(callId) }));
		for (const item of items) {
			const kind = str(item.type) ?? '';
			for (const type of ['response.output_item.added', 'response.output_item.done'] as const) {
				if (!FINAL_ITEMS[type].includes(kind)) continue;
				if (live.has(`${type}:${str(item.id) ?? ''}`)) continue;
				this.deliver(type, { item }, item);
			}
		}
		const status = str(response.status);
		this.deliver(
			status === 'incomplete' || status === 'failed' ? `response.${status}` : 'response.completed',
			{ response }
		);
		return calls;
	}

	private deliver(eventType: string, fields: JsonObject, item?: JsonObject): void {
		this.deps.deliver({
			// What the loop delivers answers the request it runs for (#157).
			delegationId: this.runTarget,
			eventType,
			event: { type: eventType, ...fields },
			...(item && { item })
		});
	}

	/** The next request's input for one function call: its result, as the API wants it. */
	private waitForResult(callId: string): Promise<JsonObject> {
		return new Promise((resolve) => {
			this.results.set(callId, (output) =>
				resolve({
					type: 'function_call_output',
					call_id: callId,
					output: typeof output === 'string' ? output : JSON.stringify(output)
				})
			);
		});
	}

	/** What the voice model is told: the answer's lead, and that the rest is on screen. */
	private spoken(answer: string): string {
		const { lead, more } = speakableLead(answer);
		if (!lead) return NO_ANSWER_SPOKEN;
		return clipBytes(more ? `${lead} ${MORE_ON_SCREEN}` : lead);
	}

	/** `session.commentary.append` (say it) or `session.thinking.append` (know it) for a delegation. */
	private tell(kind: 'commentary' | 'thinking', delegationId: string | null, content: string) {
		const sent = this.deps.liveSession()?.send({
			type: `session.${kind}.append`,
			delegation_id: delegationId,
			content
		});
		if (sent !== true)
			this.deps.warn?.(
				`${kind} for ${delegationId ?? 'the session'} not sent: the session has ended`
			);
	}
}

/** The API says the response to continue from isn't there any more. */
function lostChain(e: BackendError): boolean {
	return e.code === 'previous_response_not_found' || /previous.response/i.test(e.message);
}

/** The answer's text: the reply's `message` items, in order. */
function answerText(response: JsonObject): string {
	return outputItems(response)
		.filter((i) => i.type === 'message')
		.map((i) => replyResult(i))
		.flatMap((r) => (isObject(r) && typeof r.text === 'string' ? [r.text] : []))
		.join('\n\n');
}
