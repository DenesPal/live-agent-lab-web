// Asks the backend to answer what the user typed or pasted (#117) without colliding with a
// response that is still running: `response.create` during one may be refused (❓ for
// GPT-Live, as in the Realtime API). The items are added at once; the request waits.
import { RESPONSE_DONE_EVENTS } from '#lib/usage.ts';

export interface ResponseGateDeps {
	/** Sends `response.create`; false when it couldn't be sent. */
	request(): boolean;
	sleep(ms: number): Promise<void>;
}

/** How long after a response ends to wait for the next one (e.g. after a tool result). */
export const GATE_SETTLE_MS = 400;

export class ResponseGate {
	private busy = false;
	private pending = false;
	/** Counts started responses, so a stale wait does nothing. */
	private started = 0;

	constructor(private readonly deps: ResponseGateDeps) {}

	/** New user items need an answer: now when the backend is idle, else after its response. */
	request(): void {
		if (this.busy) this.pending = true;
		else this.deps.request();
	}

	/** A backend event, by type. */
	backendEvent(type: string): void {
		if (type === 'response.created') {
			this.busy = true;
			this.started++;
			// A response that starts after the items were added sees them: no extra request.
			this.pending = false;
		} else if (RESPONSE_DONE_EVENTS.has(type)) {
			this.busy = false;
			if (!this.pending) return;
			// A tool result may start the next response at once; that one answers the items too.
			const mine = this.started;
			void this.deps.sleep(GATE_SETTLE_MS).then(() => {
				if (!this.pending || this.busy || mine !== this.started) return;
				this.pending = false;
				this.deps.request();
			});
		}
	}

	/** The session ended: nothing more to ask. */
	cancel(): void {
		this.pending = false;
		this.started++;
	}
}
