// The active voice conversation, shared by the layout and the pages.
import { ConversationRecorder, IDLE, type RecorderSnapshot } from '#lib/conversation/recorder.ts';
import { holdConversationLock } from '#lib/conversation/locks.ts';
import { runStopHook } from '#lib/conversation/stop-hook.ts';
import { browserDeps, createSession, devLogger } from '#lib/live/index.ts';
import { getStore, type Project, type Settings } from '#lib/store/index.ts';
import { draftIssuesTool } from '#lib/tools/draft-issues.ts';
import { githubTool } from '#lib/tools/github.ts';
import { createRegistry } from '#lib/tools/registry.ts';
import { webSearchTool } from '#lib/tools/web-search.ts';
import { saveMemoryTool } from '#lib/tools/save-memory.ts';
import { conversations } from './conversations.svelte.ts';
import { memory } from './memory.svelte.ts';

const logger = devLogger('[conversation]');

function newId(): string {
	return typeof crypto !== 'undefined' && 'randomUUID' in crypto
		? crypto.randomUUID()
		: `c_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

/** The stop hook's progress, shown in the pane after a conversation. */
export type HookState =
	| { status: 'idle' }
	| { status: 'running' }
	| { status: 'done'; summarySaved: boolean; memoryUpdated: boolean }
	| { status: 'error'; message: string };

/** How long Start waits for the previous conversation's stop hook. */
const HOOK_WAIT_MS = 20_000;

class LiveConversationState {
	snapshot = $state.raw<RecorderSnapshot>(IDLE);
	/** A session is connecting, live or closing. */
	active = $derived(['connecting', 'live', 'closing'].includes(this.snapshot.status));
	/** Project of the current (or last) conversation. */
	projectId = $state<string | undefined>();
	hook = $state.raw<HookState>({ status: 'idle' });
	private recorder: ConversationRecorder | undefined;
	/** The stop hook still running, if any, and how to cancel it. */
	private pendingHook: { done: Promise<void>; abort: AbortController } | undefined;

	async start(settings: Settings, project: Project): Promise<void> {
		if (this.active) return;
		// The next conversation should start with the last one's summary and memory.
		if (this.pendingHook) {
			await Promise.race([this.pendingHook.done, new Promise((r) => setTimeout(r, HOOK_WAIT_MS))]);
		}
		if (this.active) return;
		this.projectId = project.id;
		this.hook = { status: 'idle' };
		const recorder = new ConversationRecorder(
			{
				store: getStore(),
				createSession: (options) => createSession(options, browserDeps()),
				now: () => Date.now(),
				newId,
				lock: holdConversationLock,
				// Through the shared memory state, so an open memory view updates at once.
				tools: (p, effective, { drafts }) => {
					const github = githubTool(effective.githubToken, p.repos);
					return createRegistry(
						[
							saveMemoryTool({
								projectId: p.id,
								append: (scope, text) => memory.append(scope, text)
							}),
							// Cards are useful even before a token is set: the user can copy them.
							...(p.repos.length > 0
								? [
										draftIssuesTool({
											repos: p.repos,
											canCreate: github !== undefined,
											add: (repo, issues) => drafts.add(repo, issues)
										})
									]
								: [])
						],
						// Web search runs on OpenAI's side, so it needs no token and works in every project.
						[...(github ? [github] : []), webSearchTool()]
					);
				},
				warn: (m) => logger.warn(m),
				debug: (m) => logger.debug(m)
			},
			(s) => {
				if (this.recorder !== recorder) return;
				const wasActive = this.active;
				this.snapshot = s;
				// Ended by Stop, a dropped connection or an error: show the saved state.
				if (wasActive && !this.active) {
					void conversations.refresh();
					// Kept (something was said): summarise it and update memory.
					if (s.conversation?.endedAt !== undefined) {
						void this.summarise(recorder, s.conversation.id, settings, project);
					}
				}
			}
		);
		this.recorder = recorder;
		this.snapshot = recorder.snapshot();
		try {
			await recorder.start(settings, project);
		} finally {
			await conversations.refresh();
		}
	}

	/** The stop hook: summary on the conversation, memory updated automatically. Never throws. */
	private async summarise(
		recorder: ConversationRecorder,
		conversationId: string,
		settings: Settings,
		project: Project
	): Promise<void> {
		const mine = () => this.recorder === recorder;
		this.hook = { status: 'running' };
		const abort = new AbortController();
		let finish!: () => void;
		const pending = { done: new Promise<void>((r) => (finish = r)), abort };
		this.pendingHook = pending;
		try {
			const result = await runStopHook(
				{
					signal: abort.signal,
					store: getStore(),
					fetch: (...args) => fetch(...args),
					apiBase: settings.apiBase,
					apiKey: settings.openaiKey,
					model: settings.summaryModel,
					updateMemory: (scope, update) => memory.update(scope, update)
				},
				conversationId,
				project
			);
			if (mine()) {
				this.hook = {
					status: 'done',
					summarySaved: result.summary !== '',
					memoryUpdated: result.projectMemoryChanged || result.globalMemoryChanged
				};
			}
		} catch (e) {
			const message = e instanceof Error ? e.message : String(e);
			logger.warn(`stop hook failed: ${message}`);
			if (mine() && !abort.signal.aborted) this.hook = { status: 'error', message };
		} finally {
			if (this.pendingHook === pending) this.pendingHook = undefined;
			finish();
			await conversations.refresh();
		}
	}

	/** Before Clear all data or deleting a project: the stop hook must not write anything back. */
	cancelSummary(): void {
		this.pendingHook?.abort.abort();
		this.pendingHook = undefined;
		if (this.hook.status === 'running') this.hook = { status: 'idle' };
	}

	/** Called on `pagehide`: closes the session best effort; startup repair handles the rest. */
	abandon(): void {
		if (this.active) this.recorder?.abandon();
	}

	/** Mute or unmute the microphone of the running conversation. */
	toggleMute(): void {
		this.recorder?.setMuted(!this.snapshot.muted);
	}

	async stop(): Promise<void> {
		await this.recorder?.stop();
	}

	/** Clears the pane for a new conversation (only when nothing is running). */
	reset(): void {
		if (this.active) return;
		this.recorder = undefined;
		this.snapshot = IDLE;
		this.projectId = undefined;
		this.hook = { status: 'idle' };
	}
}

export const live = new LiveConversationState();

if (typeof window !== 'undefined') {
	window.addEventListener('pagehide', () => live.abandon());
}
