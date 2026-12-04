// Responses delegation: the voice model hands work to a reasoning model through the Responses
// API (docs/gpt-live-protocol.md §2, §5). Function tools run in the browser and their results go
// back with `function_call_output` + `response.create`; hosted MCP and web search run on OpenAI's
// side and are only observed. Moved out of the recorder unchanged (#137).
import type {
	BackendEnvelope,
	LiveEvent,
	LiveSessionConfig,
	SendMessageResult,
	UserMessage
} from '#lib/live/index.ts';
import { assembleSessionConfig, type PromptContext } from '#lib/prompts/assemble.ts';
import { RESPONSES_PROMPTS } from '#lib/prompts/responses-delegation.ts';
import type { TokenUsage, ToolCall } from '#lib/store/index.ts';
import type { SentFile, SentImage } from '#lib/tools/user-input.ts';
import { ResponseGate } from '../response-gate';
import { ToolCallTracker } from '../tool-calls';
import { UsageCounter } from './usage-counter';
import type { DelegationDeps, DelegationMode } from './mode';

export class ResponsesDelegation implements DelegationMode {
	private readonly tracker: ToolCallTracker;
	/** Asks the backend to answer typed input once no response is running (#117). */
	private readonly gate: ResponseGate;
	/** Token usage of the delegated reasoning calls, per model (#88). */
	private readonly usage: UsageCounter;

	constructor(private readonly deps: DelegationDeps) {
		this.usage = new UsageCounter(deps.reasoningModel, () => deps.onUsage());
		this.gate = new ResponseGate({
			request: () => deps.liveSession()?.send({ type: 'response.create' }) === true,
			toolsRunning: () => this.tracker.runningFunctions(),
			warn: (m) => deps.warn?.(m),
			sleep: (ms) => deps.sleep(ms)
		});
		this.tracker = new ToolCallTracker({
			conversationId: deps.conversationId,
			registry: deps.registry,
			sinceStart: () => deps.sinceStart(),
			// Only while live: after session.close a result could start a new response.
			sendResult: (callId, output) => {
				const sent = deps.liveSession()?.sendFunctionResult(callId, output) === true;
				if (sent) {
					deps.resultSent();
					// The result's response.create is on its way: typed input waits for it.
					this.gate.expect();
				}
				return sent;
			},
			save: (call) => deps.saveToolCall(call),
			onChange: () => deps.onChange(),
			debug: (m) => deps.debug?.(m),
			warn: (m) => deps.warn?.(m)
		});
	}

	sessionConfig(ctx: PromptContext): LiveSessionConfig {
		return assembleSessionConfig(ctx, RESPONSES_PROMPTS);
	}

	startsActivity(envelope: BackendEnvelope): boolean {
		return ToolCallTracker.startsCall(envelope);
	}

	handleBackendEvent(envelope: BackendEnvelope): void {
		this.tracker.handle(envelope);
		this.gate.backendEvent(envelope.eventType);
		this.usage.count(envelope.eventType, envelope.event);
	}

	/** GPT-Live runs the delegation itself: the session's own events only give the timeline (#157). */
	handleSessionEvent(event: LiveEvent): void {
		if (event.type === 'transcriptDelta') this.tracker.heard(event.speaker, event.startMs);
		else if (event.type === 'delegation')
			this.tracker.recordDelegation(event.id, {
				target: event.target,
				offsetMs: event.offsetMs
			});
	}

	sessionError(): void {
		this.gate.error();
	}

	sessionEnded(): void {
		this.gate.cancel();
	}

	sendUserInput(message: UserMessage): SendMessageResult {
		// The items go in now; the answer is asked for when no response is running.
		const sent = this.deps.liveSession()?.sendUserMessage(message, { respond: false }) ?? {
			ok: false as const,
			reason: 'closed' as const
		};
		if (sent.ok) this.gate.request();
		return sent;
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
		// Hosted and built-in calls can't report back any more; local tools finish (they're quick and local).
		this.tracker.endRunning('The session ended before the call finished.');
		await this.tracker.settled(timeout);
		this.tracker.endRunning('The call did not finish before the session ended.', ['function']);
	}
}
