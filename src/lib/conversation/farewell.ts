// Ending a conversation by voice (#115): the end_session tool only asks; the
// session closes once the goodbye has been spoken. The goodbye is the backend's
// answer to the tool result, so wait for that response to start and finish,
// then for the assistant's words to stop, with a cap in case any step never
// comes (nothing here is pinned against the live API yet).
import { RESPONSE_DONE_EVENTS } from '#lib/usage.ts';

/** No new assistant words for this long after the goodbye's response: it has been said. */
export const FAREWELL_QUIET_MS = 3000;
/** Longest wait after the tool result for the goodbye, before closing anyway. */
export const FAREWELL_MAX_MS = 20_000;

type Phase = 'idle' | 'asked' | 'waiting' | 'replying' | 'speaking' | 'done';

export class Farewell {
	private phase: Phase = 'idle';
	/** The assistant has spoken since the goodbye's response started. */
	private words = false;
	/** Each quiet timer carries its number; only the latest one may end the session. */
	private timer = 0;

	constructor(
		private readonly deps: {
			sleep(ms: number): Promise<void>;
			/** Ends the session (the same as pressing Stop). */
			end(): void;
		}
	) {}

	/** The tool was called. Once only. */
	request(): void {
		if (this.phase === 'idle') this.phase = 'asked';
	}

	/** The tool's result went back to the backend, which answers with the goodbye. */
	resultSent(): void {
		if (this.phase !== 'asked') return;
		this.phase = 'waiting';
		void this.deps.sleep(FAREWELL_MAX_MS).then(() => this.finish());
	}

	/** A backend response event, by type. */
	backendEvent(type: string): void {
		// The response that made the call may still be finishing; the goodbye is the next one.
		if (this.phase === 'waiting' && type === 'response.created') this.phase = 'replying';
		else if (this.phase === 'replying' && RESPONSE_DONE_EVENTS.has(type)) {
			this.phase = 'speaking';
			// The voice may start speaking only after this: wait for its first words (the cap
			// still applies), so the goodbye is never closed before it was heard.
			if (this.words) this.arm();
		}
	}

	/** The assistant said more words. */
	assistantWords(): void {
		if (this.phase === 'replying') this.words = true;
		else if (this.phase === 'speaking') this.arm();
	}

	/** The session ended some other way. */
	cancel(): void {
		this.phase = 'done';
	}

	private arm() {
		const mine = ++this.timer;
		void this.deps.sleep(FAREWELL_QUIET_MS).then(() => {
			if (mine === this.timer) this.finish();
		});
	}

	private finish() {
		if (this.phase === 'idle' || this.phase === 'done') return;
		this.phase = 'done';
		this.deps.end();
	}
}
