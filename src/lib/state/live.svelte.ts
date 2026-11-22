// The active voice conversation, shared by the layout and the pages.
import { ConversationRecorder, IDLE, type RecorderSnapshot } from '#lib/conversation/recorder.ts';
import { holdConversationLock } from '#lib/conversation/locks.ts';
import { runStopHook } from '#lib/conversation/stop-hook.ts';
import { browserDeps, createSession, devLogger } from '#lib/live/index.ts';
import { getStore, type Project, type Settings } from '#lib/store/index.ts';
import { createRegistry } from '#lib/tools/registry.ts';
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
	| { status: 'done'; memoryUpdated: boolean }
	| { status: 'error'; message: string };

class LiveConversationState {
	snapshot = $state.raw<RecorderSnapshot>(IDLE);
	/** A session is connecting, live or closing. */
	active = $derived(['connecting', 'live', 'closing'].includes(this.snapshot.status));
	/** Project of the current (or last) conversation. */
	projectId = $state<string | undefined>();
	hook = $state.raw<HookState>({ status: 'idle' });
	private recorder: ConversationRecorder | undefined;

	async start(settings: Settings, project: Project): Promise<void> {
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
				tools: (p) =>
					createRegistry([
						saveMemoryTool({ projectId: p.id, append: (scope, text) => memory.append(scope, text) })
					]),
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
		try {
			const result = await runStopHook(
				{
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
					memoryUpdated: result.projectMemoryChanged || result.globalMemoryChanged
				};
			}
		} catch (e) {
			const message = e instanceof Error ? e.message : String(e);
			logger.warn(`stop hook failed: ${message}`);
			if (mine()) this.hook = { status: 'error', message };
		} finally {
			await conversations.refresh();
		}
	}

	/** Called on `pagehide`: closes the session best effort; startup repair handles the rest. */
	abandon(): void {
		if (this.active) this.recorder?.abandon();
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
