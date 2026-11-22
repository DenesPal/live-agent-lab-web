// The active voice conversation, shared by the layout and the pages.
import { ConversationRecorder, IDLE, type RecorderSnapshot } from '#lib/conversation/recorder.ts';
import { holdConversationLock } from '#lib/conversation/locks.ts';
import { browserDeps, createSession, devLogger } from '#lib/live/index.ts';
import { getStore, type Settings } from '#lib/store/index.ts';
import { conversations } from './conversations.svelte.ts';

const logger = devLogger('[conversation]');

function newId(): string {
	return typeof crypto !== 'undefined' && 'randomUUID' in crypto
		? crypto.randomUUID()
		: `c_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

class LiveConversationState {
	snapshot = $state.raw<RecorderSnapshot>(IDLE);
	/** A session is connecting, live or closing. */
	active = $derived(['connecting', 'live', 'closing'].includes(this.snapshot.status));
	private recorder: ConversationRecorder | undefined;

	async start(settings: Settings): Promise<void> {
		if (this.active) return;
		const recorder = new ConversationRecorder(
			{
				store: getStore(),
				createSession: (options) => createSession(options, browserDeps()),
				now: () => Date.now(),
				newId,
				lock: holdConversationLock,
				warn: (m) => logger.warn(m)
			},
			(s) => {
				if (this.recorder !== recorder) return;
				const wasActive = this.active;
				this.snapshot = s;
				// Ended by Stop, a dropped connection or an error: show the saved state.
				if (wasActive && !this.active) void conversations.refresh();
			}
		);
		this.recorder = recorder;
		this.snapshot = recorder.snapshot();
		try {
			await recorder.start(settings);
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
	}
}

export const live = new LiveConversationState();

if (typeof window !== 'undefined') {
	window.addEventListener('pagehide', () => live.abandon());
}
