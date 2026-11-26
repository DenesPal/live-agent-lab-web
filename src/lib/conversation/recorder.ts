// Runs one voice conversation: starts the live session, builds the transcript
// from deltas, persists everything through the Store, and ends cleanly on
// Stop, connection drop or error. UI-independent; the Svelte wrapper mirrors
// its snapshots into reactive state.
import type { JsonObject, LiveEvent, LiveSession, SessionOptions } from '#lib/live/index.ts';
import type {
	Conversation,
	JsonValue,
	Project,
	Settings,
	Store,
	IssueCard,
	IssueDraft,
	TokenUsage,
	ToolCall,
	TranscriptFragment
} from '#lib/store/index.ts';
import { hasUserInput, inputTitle, type SentFile, type SentImage } from '#lib/tools/user-input.ts';
import type { FilePayload } from '#lib/files.ts';
import { IMAGE_BUDGET, imageBudget } from '#lib/images.ts';
import { assembleSessionConfig } from '#lib/prompts/assemble.ts';
import { EMPTY_REGISTRY, type ToolRegistry } from '#lib/tools/registry.ts';
import { effectiveSettings } from '#lib/projects.ts';
import { addUsage, RESPONSE_DONE_EVENTS, responseUsage } from '#lib/usage.ts';
import { conversationDelta } from '#lib/usage-totals.ts';
import { loadPromptContext } from './context';
import { DraftBook } from './drafts';
import { Farewell } from './farewell';
import { ResponseGate } from './response-gate';
import { IssueBook } from './issue-cards';
import { ToolCallTracker } from './tool-calls';
import { TranscriptBuilder, titleFrom } from './transcript';
import { createFragmentWriter, type FragmentWriter } from './writer';

export type RecorderStatus = 'idle' | 'connecting' | 'live' | 'closing' | 'ended' | 'error';

export interface RecorderSnapshot {
	status: RecorderStatus;
	/** Shown in the pane. */
	error?: string;
	/** Set once the conversation exists in the store. */
	conversation?: Conversation;
	fragments: readonly TranscriptFragment[];
	/** Activity lines, in start order. */
	toolCalls: readonly ToolCall[];
	/** Issue draft cards, in the order drafted. */
	drafts: readonly IssueDraft[];
	/** Cards of GitHub issues shown or created, in the order shown. */
	issueCards: readonly IssueCard[];
	/** The microphone is muted (the session stays open). */
	muted: boolean;
}

/** A file in what the user sent (#133): what is shown and kept, and what the model gets. */
export type UserInputFile = SentFile & { payload: FilePayload };

/**
 * What the user sent during a conversation (#117, #133): text, images (data URLs plus
 * previews) and files (text, PDFs and others).
 */
export interface UserInput {
	text: string;
	images: readonly (SentImage & { dataUrl: string })[];
	files?: readonly UserInputFile[];
}

export type SendInputResult = { ok: true } | { ok: false; error: string };

/** What a tool factory gets about the conversation it serves. */
export interface ToolContext {
	drafts: DraftBook;
	issues: IssueBook;
	/** The user asked to end the conversation: it closes once the goodbye is spoken (#115). */
	endSession(): void;
}

export interface RecorderDeps {
	store: Store;
	createSession(options: SessionOptions): LiveSession;
	now(): number;
	newId(): string;
	/** Called for internal failures that shouldn't stop the conversation (e.g. a failed write). */
	warn?(message: string): void;
	/** Marks the conversation live (for other tabs' startup repair) until the release is called. */
	lock?(conversationId: string): Promise<() => void>;
	/** Tools for this conversation (none by default). */
	tools?(project: Project, settings: Settings, context: ToolContext): ToolRegistry;
	debug?(message: string): void;
	/** Resolves after `ms` (default: setTimeout); bounds waiting for tools at the end. */
	sleep?(ms: number): Promise<void>;
}

/** How long the end of a conversation waits for local tools still running. */
export const TOOL_SETTLE_MS = 5000;

export const IDLE: RecorderSnapshot = Object.freeze({
	status: 'idle',
	fragments: [],
	toolCalls: [],
	drafts: [],
	issueCards: [],
	muted: false
});

export class ConversationRecorder {
	private status: RecorderStatus = 'idle';
	private error: string | undefined;
	private conversation: Conversation | undefined;
	private transcript: TranscriptBuilder | undefined;
	private writer: FragmentWriter;
	private session: LiveSession | undefined;
	private usage: JsonValue | undefined;
	/** Token usage of the delegated reasoning calls, per model (#88). */
	private backendUsage: TokenUsage[] = [];
	/** Responses already counted, so a repeated completion event isn't counted twice. */
	private readonly countedResponses = new Set<string>();
	private reasoningModel = '';
	private finished: Promise<void> | undefined;
	/** Stop pressed before the session object existed (during the first save). */
	private stopRequested = false;
	private releaseLock: (() => void) | undefined;
	private toolCalls: ToolCallTracker | undefined;
	private drafts: DraftBook | undefined;
	private issues: IssueBook | undefined;
	/** Ends the conversation after a spoken goodbye, when end_session was called (#115). */
	private farewell: Farewell | undefined;
	/** Asks the backend to answer typed input once no response is running (#117). */
	private gate: ResponseGate | undefined;
	/** Kept here too, so a mute pressed before the session existed still applies. */
	private muted = false;

	constructor(
		private readonly deps: RecorderDeps,
		private readonly onChange: (snapshot: RecorderSnapshot) => void
	) {
		this.writer = createFragmentWriter(deps.store, (e) =>
			this.deps.warn?.(`could not save transcript: ${String(e)}`)
		);
	}

	snapshot(): RecorderSnapshot {
		return {
			status: this.status,
			error: this.error,
			conversation: this.conversation && { ...this.conversation },
			fragments: [...(this.transcript?.fragments ?? [])],
			toolCalls: this.toolCalls?.list() ?? [],
			drafts: this.drafts?.list() ?? [],
			issueCards: this.issues?.list() ?? [],
			muted: this.muted
		};
	}

	private changed() {
		this.onChange(this.snapshot());
	}

	/** Creates the conversation and connects. Resolves when the session is created or has failed. */
	async start(globalSettings: Settings, project: Project): Promise<void> {
		if (this.status !== 'idle') throw new Error('This recorder was already started.');
		const settings = effectiveSettings(globalSettings, project);
		const startedAt = this.deps.now();
		this.reasoningModel = settings.reasoningModel;
		const conversation: Conversation = {
			id: this.deps.newId(),
			projectId: project.id,
			startedAt,
			// For the cost estimate (#88); `backendUsage` set marks the tokens as recorded.
			voiceModel: settings.voiceModel,
			backendUsage: []
		};
		this.conversation = conversation;
		this.transcript = new TranscriptBuilder(conversation.id, startedAt);
		this.status = 'connecting';
		this.changed();
		try {
			// Before the record exists, so another tab's repair never sees it unlocked.
			this.releaseLock = await this.deps.lock?.(conversation.id);
			await this.deps.store.saveConversation(conversation);
		} catch (e) {
			this.unlock();
			this.conversation = undefined;
			this.status = 'error';
			this.error = `Could not save the conversation: ${e instanceof Error ? e.message : String(e)}`;
			this.changed();
			return;
		}
		let session: LiveSession;
		try {
			const drafts = new DraftBook({
				conversationId: conversation.id,
				sinceStart: () => this.deps.now() - startedAt,
				save: (d) => this.deps.store.saveDraft(d),
				onChange: () => this.changed(),
				warn: (m) => this.deps.warn?.(m)
			});
			this.drafts = drafts;
			const issues = new IssueBook({
				conversationId: conversation.id,
				sinceStart: () => this.deps.now() - startedAt,
				save: (c) => this.deps.store.saveIssueCard(c),
				onChange: () => this.changed(),
				warn: (m) => this.deps.warn?.(m)
			});
			this.issues = issues;
			const farewell = new Farewell({
				sleep: (ms) => this.sleep(ms),
				end: () => void this.stop()
			});
			this.farewell = farewell;
			this.gate = new ResponseGate({
				request: () =>
					this.session?.state === 'live' && this.session.send({ type: 'response.create' }),
				toolsRunning: () => this.toolCalls?.runningFunctions() ?? 0,
				warn: (m) => this.deps.warn?.(m),
				sleep: (ms) => this.sleep(ms)
			});
			const registry =
				this.deps.tools?.(project, settings, {
					drafts,
					issues,
					endSession: () => farewell.request()
				}) ?? EMPTY_REGISTRY;
			this.toolCalls = new ToolCallTracker({
				conversationId: conversation.id,
				registry,
				sinceStart: () => this.deps.now() - startedAt,
				// Only while live: after session.close a result could start a new response.
				sendResult: (callId, output) => {
					const sent =
						this.session?.state === 'live' && this.session.sendFunctionResult(callId, output);
					if (sent) {
						farewell.resultSent();
						// The result's response.create is on its way: typed input waits for it.
						this.gate?.expect();
					}
					return sent;
				},
				save: (call) => this.deps.store.saveToolCall(call),
				onChange: () => this.changed(),
				debug: (m) => this.deps.debug?.(m),
				warn: (m) => this.deps.warn?.(m)
			});
			const context = await loadPromptContext(
				this.deps.store,
				settings,
				project,
				registry.specs,
				(m) => this.deps.warn?.(m)
			);
			if (this.stopRequested) {
				// Stopped before connecting: nothing was said, so nothing is kept.
				await this.discard(conversation.id, 'ended');
				return;
			}
			session = this.deps.createSession({
				apiBase: settings.apiBase,
				apiKey: settings.openaiKey,
				session: assembleSessionConfig(context)
			});
		} catch (e) {
			this.error = `Could not prepare the conversation: ${e instanceof Error ? e.message : String(e)}`;
			await this.discard(conversation.id, 'error');
			return;
		}
		this.session = session;
		session.setMuted(this.muted);
		session.on((event) => this.onEvent(event));
		try {
			await session.start();
		} catch {
			// The session emitted `error` and `ended`; onEnded saved the outcome.
		}
		await this.finished;
	}

	/** Ends the conversation (no-op when already ended). */
	async stop(): Promise<void> {
		if (!this.session) {
			if (this.status === 'connecting') {
				this.stopRequested = true;
				this.status = 'closing';
				this.changed();
			}
			return;
		}
		if (this.status === 'live' || this.status === 'connecting') {
			this.status = 'closing';
			this.changed();
		}
		await this.session.close();
		await this.finished;
	}

	/** Mutes or unmutes the microphone while connecting or live. */
	setMuted(muted: boolean): void {
		if (this.status !== 'connecting' && this.status !== 'live') return;
		if (this.muted === muted) return;
		this.muted = muted;
		this.session?.setMuted(muted);
		this.changed();
	}

	/**
	 * Gives the model what the user typed or pasted, and shows it in the work panel. Fails with a
	 * message to show when the session isn't live or the images don't fit; nothing is kept then.
	 */
	sendUserInput(input: UserInput): SendInputResult {
		if (this.status !== 'live' || !this.session) {
			return { ok: false, error: 'The conversation is not live, so nothing was sent.' };
		}
		const files = input.files ?? [];
		// The items go in now; the answer is asked for when no response is running.
		const sent = this.session.sendUserMessage(
			{
				text: input.text,
				images: input.images.map((i) => i.dataUrl),
				files: files.map(({ name, payload }) => ({ name, ...payload }))
			},
			{ respond: false }
		);
		if (!sent.ok) {
			const error = {
				closed: 'Could not send: the connection is not open.',
				too_large:
					'That is too large to send. Shorten the text, or send fewer or smaller attachments.',
				empty: 'Type something or attach an image or file first.'
			}[sent.reason];
			return { ok: false, error };
		}
		this.gate?.request();
		// A typed message splits the speech around it, like a tool call does.
		this.transcript?.closeTurns();
		this.toolCalls?.recordUserInput(
			input.text,
			input.images.map(({ name, thumb }) => ({ name, thumb })),
			files.map(({ name, size, kind }) => ({ name, size, kind }))
		);
		return { ok: true };
	}

	/** The data URL budget for one pasted image on this connection. */
	imageBudget(): number {
		return this.session ? imageBudget(this.session.maxMessageBytes()) : IMAGE_BUDGET;
	}

	private onEvent(event: LiveEvent) {
		switch (event.type) {
			case 'started':
				if (this.status === 'connecting') {
					this.status = 'live';
					this.changed();
				}
				// Price the model that actually runs (#88), should the server differ from the setting.
				if (event.model && this.conversation && event.model !== this.conversation.voiceModel) {
					const id = this.conversation.id;
					const voiceModel = event.model;
					this.conversation = { ...this.conversation, voiceModel };
					void this.safely(async () => {
						await this.deps.store.updateConversation(id, { voiceModel });
					});
				}
				break;
			case 'transcriptDelta': {
				if (!this.transcript) return;
				if (event.speaker === 'assistant') this.farewell?.assistantWords();
				const fragment = this.transcript.applyDelta(event.speaker, event.text, this.deps.now());
				this.writer.write(fragment);
				this.changed();
				break;
			}
			case 'usage':
				this.usage = event.usage;
				this.saveUsage();
				break;
			case 'closed':
				if (event.usage !== undefined) {
					this.usage = event.usage;
					// Now, not only at the end save, which first waits for tools.
					this.saveUsage();
				}
				break;
			case 'error':
				this.gate?.error();
				this.error = event.message;
				this.changed();
				break;
			case 'ended':
				this.finished = this.onEnded(event.reason, event.detail);
				break;
			case 'backendEvent':
				// Words after the activity line start a new utterance, so the line sits between them.
				if (ToolCallTracker.startsCall(event.envelope)) this.transcript?.closeTurns();
				this.toolCalls?.handle(event.envelope);
				this.farewell?.backendEvent(event.envelope.eventType);
				this.gate?.backendEvent(event.envelope.eventType);
				// An issue created through GitHub turns its draft card into a link; one created
				// without a draft, and one the model reads, go to the issue cards.
				if (!this.drafts?.observe(event.envelope)) this.issues?.observe(event.envelope);
				this.countBackendUsage(event.envelope.eventType, event.envelope.event);
				break;
		}
	}

	/** Adds a finished delegated response's token usage (#88). */
	private countBackendUsage(eventType: string, event: JsonObject) {
		if (!RESPONSE_DONE_EVENTS.has(eventType)) return;
		const response = event.response;
		const used = responseUsage(response, this.reasoningModel);
		if (!used) return;
		const id = (response as { id?: unknown }).id;
		if (typeof id === 'string') {
			if (this.countedResponses.has(id)) return;
			this.countedResponses.add(id);
		}
		this.backendUsage = addUsage(this.backendUsage, used);
		this.saveUsage();
	}

	/**
	 * Saves usage as it arrives, so the cost survives a reload or a closed tab
	 * (#88). A patch, so it can't overwrite other fields; a conversation
	 * already deleted stays deleted.
	 */
	private saveUsage() {
		const id = this.conversation?.id;
		if (!id) return;
		const patch: Partial<Conversation> = {
			backendUsage: this.backendUsage,
			...(this.usage !== undefined && { usage: this.usage })
		};
		void this.safely(async () => {
			await this.deps.store.updateConversation(id, patch);
		});
	}

	private async onEnded(reason: 'stopped' | 'dropped' | 'error', detail?: string): Promise<void> {
		this.farewell?.cancel();
		this.gate?.cancel();
		try {
			await this.saveOutcome(reason, detail);
		} finally {
			this.unlock();
		}
	}

	/** Before any session existed: drop the empty record and end. */
	private async discard(id: string, status: 'ended' | 'error') {
		await this.safely(() => this.deps.store.deleteConversation(id));
		this.unlock();
		this.conversation = undefined;
		this.status = status;
		this.changed();
	}

	private unlock() {
		this.releaseLock?.();
		this.releaseLock = undefined;
	}

	private async saveOutcome(reason: 'stopped' | 'dropped' | 'error', detail?: string) {
		const conversation = this.conversation;
		if (!conversation) return;
		// Hosted and built-in calls can't report back any more; local tools finish (they're quick and local).
		this.toolCalls?.endRunning('The session ended before the call finished.');
		await this.toolCalls?.settled(this.sleep(TOOL_SETTLE_MS));
		this.toolCalls?.endRunning('The call did not finish before the session ended.', ['function']);
		await this.writer.flush();
		await this.drafts?.flush();
		await this.issues?.flush();
		const fragments = this.transcript?.fragments ?? [];
		// Something typed or pasted is content too, even when nothing was said (#117).
		const calls = this.toolCalls?.list() ?? [];
		const sentInput = hasUserInput(calls);

		if (fragments.length === 0 && !sentInput) {
			// Nothing was said: don't leave an empty conversation behind. Billed seconds still
			// count, and first: the record marks them counted, and if the tab closes before the
			// delete, startup repair sees the mark and doesn't add them again.
			await this.countUsage(
				{ ...conversation, usage: this.usage, backendUsage: this.backendUsage },
				true
			);
			await this.safely(() => this.deps.store.deleteConversation(conversation.id));
			this.conversation = undefined;
			if (reason === 'error') {
				this.status = 'error';
				this.error ??= detail ?? 'The session failed.';
			} else {
				this.status = 'ended';
				if (reason === 'dropped') this.error = `Connection lost (${detail ?? 'dropped'}).`;
			}
			this.changed();
			return;
		}

		const patch: Partial<Conversation> = {
			endedAt: this.deps.now(),
			endReason: reason,
			title: titleFrom(fragments) ?? inputTitle(calls),
			...(this.usage !== undefined && { usage: this.usage }),
			backendUsage: this.backendUsage,
			...(reason === 'error' && { error: this.error ?? detail }),
			...(reason === 'dropped' && { error: `Connection lost (${detail ?? 'dropped'}).` }),
			// A normal stop clears any earlier error on the record.
			...(reason === 'stopped' && { error: undefined })
		};
		this.conversation = { ...conversation, ...patch };
		// Counted before the end save: a tab closed in between is then repaired without a double count.
		await this.countUsage(this.conversation);
		// A patch, so a concurrent writer (the stop hook in M2) can't lose fields.
		await this.safely(async () => {
			const saved = await this.deps.store.updateConversation(conversation.id, patch);
			if (!saved) this.deps.warn?.(`conversation ${conversation.id} was missing at the end save`);
		});
		if (reason === 'dropped') {
			this.error =
				detail === 'closed by the server'
					? 'The server ended the session. The transcript is saved.'
					: 'Connection lost. The session ended; the transcript is saved.';
		}
		// A non-fatal server error during a conversation that was then stopped normally is old news.
		if (reason === 'stopped') this.error = undefined;
		this.status = reason === 'error' ? 'error' : 'ended';
		this.changed();
	}

	/**
	 * Adds the session's usage to the global totals (#124), once: the store skips
	 * a conversation that is already counted. A failure only costs the count.
	 */
	private async countUsage(c: Conversation, discarded = false) {
		const delta = conversationDelta(c, discarded);
		if (!delta) return;
		await this.safely(async () => {
			await this.deps.store.addUsageTotals(delta, this.deps.now(), c.id);
		});
	}

	private sleep(ms: number): Promise<void> {
		return this.deps.sleep?.(ms) ?? new Promise<void>((r) => setTimeout(r, ms));
	}

	/** Page is going away (reload, tab close): tell the server, best effort, without waiting. */
	abandon(): void {
		void this.session?.close();
	}

	private async safely(fn: () => Promise<void>) {
		try {
			await fn();
		} catch (e) {
			this.deps.warn?.(`could not save conversation: ${String(e)}`);
		}
	}
}
