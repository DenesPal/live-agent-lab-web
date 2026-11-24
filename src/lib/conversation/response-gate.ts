// Asks the backend to answer what the user typed or pasted (#117) without colliding with
// another response: `response.create` while one runs or is about to start may be refused (❓ for
// GPT-Live, as in the Realtime API). The items are added at once; only the request waits.
import { RESPONSE_DONE_EVENTS } from '#lib/usage.ts';

export interface ResponseGateDeps {
	/** Sends `response.create`; false when it couldn't be sent. */
	request(): boolean;
	warn?(message: string): void;
	/** Local function tools still running: their results start the next response. */
	toolsRunning(): number;
	sleep(ms: number): Promise<void>;
}

/** How long after a response ends to wait for the next one (e.g. after a tool result). */
export const GATE_SETTLE_MS = 400;
/** Longest wait for a running or requested response before asking anyway. */
export const GATE_MAX_WAIT_MS = 45_000;
/** Requests sent for one input before giving up (refused, or never started). */
export const GATE_MAX_ATTEMPTS = 3;

export class ResponseGate {
	/** A backend response is running. */
	private busy = false;
	/** A `response.create` went out and its `response.created` hasn't arrived. */
	private requested = false;
	/** That request was the gate's own, for typed input: retried if it is refused. */
	private ownRequest = false;
	/** Typed input waits for an answer. */
	private pending = false;
	/** The waiting input came while a request was in flight: that response may not see it. */
	private pendingAfterRequest = false;
	/** Counts state changes, so a stale wait does nothing. */
	private epoch = 0;
	/** Identifies the input waiting now, for its longest-wait timer. */
	private waiting = 0;
	/** The session ended. */
	private cancelled = false;
	/** Requests sent for the input waiting now. */
	private attempts = 0;
	/** Identifies the request in flight, for its own longest-wait timer. */
	private inFlight = 0;

	constructor(private readonly deps: ResponseGateDeps) {}

	/** New user items need an answer: now when nothing runs, else once the backend is free. */
	request(): void {
		const fresh = !this.pending;
		// Each submission gets its own budget, also one added while a refused request settles.
		this.attempts = 0;
		// Input added while a request is in flight may be missed by that response.
		if (fresh || this.requested) this.pendingAfterRequest = this.requested;
		this.pending = true;
		this.flush();
		if (this.pending && fresh) this.armMaxWait(++this.waiting);
	}

	/** Something else (a tool result) sent `response.create`. */
	expect(): void {
		this.requested = true;
		this.ownRequest = false;
		this.inFlight++;
		this.epoch++;
	}

	/** A backend event, by type. */
	backendEvent(type: string): void {
		if (type === 'error') {
			// A backend error event (❓ whether GPT-Live sends them this way): like a top-level one.
			this.error();
		} else if (type === 'response.created') {
			this.busy = true;
			this.attempts = 0;
			this.requested = false;
			this.ownRequest = false;
			this.inFlight++;
			this.epoch++;
			// A response that starts after the items were added sees them: no extra request.
			if (this.pending && !this.pendingAfterRequest) {
				this.pending = false;
				this.waiting++;
			}
			this.pendingAfterRequest = false;
		} else if (RESPONSE_DONE_EVENTS.has(type)) {
			this.busy = false;
			this.settleThenFlush();
		}
	}

	/** A top-level error: a request in flight may have been refused. */
	error(): void {
		if (!this.requested) return;
		this.requested = false;
		this.inFlight++;
		// Our own request was refused: its input still needs an answer. If the error was about
		// something else, the response that then starts clears this again.
		if (this.ownRequest && !this.pending) {
			this.pending = true;
			this.armMaxWait(++this.waiting);
		}
		this.ownRequest = false;
		this.settleThenFlush();
	}

	/** The session ended: nothing more to ask. */
	cancel(): void {
		this.pending = false;
		this.cancelled = true;
		this.epoch++;
		this.waiting++;
		this.inFlight++;
	}

	private flush() {
		if (!this.pending || this.busy || this.requested || this.deps.toolsRunning() > 0) return;
		this.send();
	}

	/** Sends `response.create` for the waiting input; it keeps waiting until one goes out. */
	private send() {
		if (this.cancelled) return;
		if (this.attempts >= GATE_MAX_ATTEMPTS) {
			// Refused or unanswered every time: stop asking. The input stays in the backend's
			// conversation, so the next response sees it.
			this.deps.warn?.(`no response started after ${this.attempts} requests; giving up`);
			this.pending = false;
			this.pendingAfterRequest = false;
			this.waiting++;
			return;
		}
		if (!this.deps.request()) {
			// Not sent (e.g. the channel's buffer is full): the input still waits; try again.
			this.settleThenFlush();
			return;
		}
		this.pending = false;
		this.pendingAfterRequest = false;
		this.waiting++;
		this.requested = this.ownRequest = true;
		this.attempts++;
		this.armRequestWait(++this.inFlight);
	}

	/** A tool result may start the next response at once; that one answers the items too. */
	private settleThenFlush() {
		if (!this.pending) return;
		const mine = ++this.epoch;
		void this.deps.sleep(GATE_SETTLE_MS).then(() => {
			if (mine === this.epoch) this.flush();
		});
	}

	/** A response whose end never arrives (or a lost request) must not hold the input forever. */
	private armMaxWait(mine: number) {
		void this.deps.sleep(GATE_MAX_WAIT_MS).then(() => {
			if (!this.pending || mine !== this.waiting) return;
			this.busy = false;
			this.requested = false;
			this.send();
		});
	}

	/** Our own request that neither starts a response nor fails: the input waits again. */
	private armRequestWait(mine: number) {
		void this.deps.sleep(GATE_MAX_WAIT_MS).then(() => {
			if (mine !== this.inFlight || !this.requested || !this.ownRequest) return;
			this.requested = false;
			this.ownRequest = false;
			this.inFlight++;
			if (!this.pending) {
				this.pending = true;
				this.armMaxWait(++this.waiting);
			}
			this.flush();
		});
	}
}
