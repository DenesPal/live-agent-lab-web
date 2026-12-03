// How the voice model's work reaches a backend and comes back (#137). The recorder talks only to
// this interface, so a second mode (client delegation, #138) is a new module plus one line in the
// factory, not `if (mode)` branches through the recorder. Everything else stays shared: the WebRTC
// session (`src/lib/live`), transcript, store, memory, stop hook, drafts and issue cards.
import type {
	BackendEnvelope,
	LiveEvent,
	LiveSession,
	LiveSessionConfig,
	SendMessageResult,
	UserMessage
} from '#lib/live/index.ts';
import type { PromptContext } from '#lib/prompts/assemble.ts';
import type { SentFile, SentImage } from '#lib/tools/user-input.ts';
import type { ToolRegistry } from '#lib/tools/registry.ts';
import type { Settings, TokenUsage, ToolCall } from '#lib/store/index.ts';

/** What a mode needs from the conversation it serves. */
export interface DelegationDeps {
	conversationId: string;
	registry: ToolRegistry;
	/** The conversation's effective settings (project overrides applied): they pick the mode and its backend. */
	settings: Settings;
	/** Names the model in usage when a reply doesn't. */
	reasoningModel: string;
	/** For the modes that call the Responses API themselves (client delegation, #138). */
	fetch: typeof fetch;
	/**
	 * Feeds a backend event the mode made itself through the path an event from the session takes
	 * (activity lines, draft and issue cards, the goodbye): `handleBackendEvent` sees it too.
	 */
	deliver(envelope: BackendEnvelope): void;
	/** Milliseconds since the conversation started. */
	sinceStart(): number;
	/** The session while it is live, else undefined: nothing is sent once it has closed. */
	liveSession(): LiveSession | undefined;
	/** A tool result went to the backend (the goodbye waits for it, #115). */
	resultSent(): void;
	saveToolCall(call: ToolCall): Promise<void>;
	/** Activity lines changed. */
	onChange(): void;
	/** Backend token usage changed: save it. */
	onUsage(): void;
	debug?(message: string): void;
	warn?(message: string): void;
	/** Resolves after `ms`. */
	sleep(ms: number): Promise<void>;
}

export interface DelegationMode {
	/** The `session` object for `/v1/live/sessions`: prompts and the delegation block. */
	sessionConfig(ctx: PromptContext): LiveSessionConfig;

	/** Whether this backend event starts an activity line (the transcript closes open utterances first). */
	startsActivity(envelope: BackendEnvelope): boolean;
	/** Handles a backend event: tool calls and their results, usage, and pacing of typed input. */
	handleBackendEvent(envelope: BackendEnvelope): void;
	/** Sees every event of the session first: client delegation reads transcript deltas and requests here. */
	handleSessionEvent(event: LiveEvent): void;
	/** A non-fatal error on the session. */
	sessionError(): void;
	/** The session ended: stop waiting for anything. */
	sessionEnded(): void;

	/** Gives the backend what the user typed or pasted, to be answered when it is free. */
	sendUserInput(message: UserMessage): SendMessageResult;
	/** Adds what the user sent to the activity lines (#117). */
	recordUserInput(text: string, images: readonly SentImage[], files: readonly SentFile[]): void;

	/** Activity lines, in start order. */
	toolCalls(): ToolCall[];
	/** Token usage of the backend's replies, per model (#88). */
	backendUsage(): TokenUsage[];
	/**
	 * At the end: calls that can no longer report back are ended, local tools get until `timeout`
	 * to finish, and what is still running after that is given up on.
	 */
	settle(timeout: Promise<void>): Promise<void>;
}
