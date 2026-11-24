import { describe, expect, it } from 'vitest';
import { GATE_MAX_WAIT_MS, GATE_SETTLE_MS, ResponseGate } from './response-gate';

function setup() {
	let requests = 0;
	let tools = 0;
	const warnings: string[] = [];
	const waits: { ms: number; resolve: () => void }[] = [];
	const gate = new ResponseGate({
		request: () => {
			requests++;
			return true;
		},
		toolsRunning: () => tools,
		warn: (message) => warnings.push(message),
		sleep: (ms) => new Promise<void>((resolve) => waits.push({ ms, resolve }))
	});
	/** Ends the first pending wait of that length. */
	const elapse = async (ms: number) => {
		const i = waits.findIndex((w) => w.ms === ms);
		if (i >= 0) waits.splice(i, 1)[0].resolve();
		await Promise.resolve();
		await Promise.resolve();
	};
	return {
		gate,
		requests: () => requests,
		setTools: (n: number) => (tools = n),
		waits,
		warnings,
		elapse
	};
}

describe('ResponseGate (#117)', () => {
	it('asks at once when nothing runs', () => {
		const t = setup();
		t.gate.request();
		expect(t.requests()).toBe(1);
	});

	it('waits for a running response to finish, then asks once', async () => {
		const t = setup();
		t.gate.backendEvent('response.created');
		t.gate.request();
		t.gate.request();
		expect(t.requests()).toBe(0);
		t.gate.backendEvent('response.completed');
		await t.elapse(GATE_SETTLE_MS);
		expect(t.requests()).toBe(1);
	});

	it('sends no second request while the first is on its way, and answers both in turn', async () => {
		const t = setup();
		t.gate.request();
		t.gate.request();
		expect(t.requests()).toBe(1);
		// The response that starts may not have seen the second message: it gets its own answer.
		t.gate.backendEvent('response.created');
		t.gate.backendEvent('response.completed');
		await t.elapse(GATE_SETTLE_MS);
		expect(t.requests()).toBe(2);
	});

	it('does not ask when the next response starts by itself (e.g. after a tool result)', async () => {
		const t = setup();
		t.gate.backendEvent('response.created');
		t.gate.request();
		t.gate.backendEvent('response.completed');
		t.gate.backendEvent('response.created');
		await t.elapse(GATE_SETTLE_MS);
		t.gate.backendEvent('response.completed');
		expect(t.requests()).toBe(0);
	});

	it('waits for running tools and for a tool result’s own request', async () => {
		const t = setup();
		t.setTools(1);
		t.gate.request();
		expect(t.requests()).toBe(0);
		// The result went out with its own response.create.
		t.setTools(0);
		t.gate.expect();
		t.gate.request();
		expect(t.requests()).toBe(0);
		t.gate.backendEvent('response.created');
		t.gate.backendEvent('response.completed');
		await t.elapse(GATE_SETTLE_MS);
		// The second input came while the result's request was in flight.
		expect(t.requests()).toBe(1);
	});

	it('asks after a failed or incomplete response too, but not after the session ended', async () => {
		const t = setup();
		t.gate.backendEvent('response.created');
		t.gate.request();
		t.gate.backendEvent('response.failed');
		await t.elapse(GATE_SETTLE_MS);
		expect(t.requests()).toBe(1);

		t.gate.backendEvent('response.created');
		t.gate.request();
		t.gate.backendEvent('response.incomplete');
		t.gate.cancel();
		await t.elapse(GATE_SETTLE_MS);
		expect(t.requests()).toBe(1);
	});

	it('asks again after an error refused the request in flight', async () => {
		const t = setup();
		t.gate.request();
		t.gate.request();
		t.gate.error();
		await t.elapse(GATE_SETTLE_MS);
		expect(t.requests()).toBe(2);
	});

	it('retries a single input whose request was refused', async () => {
		const t = setup();
		t.gate.request();
		expect(t.requests()).toBe(1);
		t.gate.error();
		await t.elapse(GATE_SETTLE_MS);
		expect(t.requests()).toBe(2);
		// An error about something else, after the response started, asks nothing more.
		t.gate.backendEvent('response.created');
		t.gate.error();
		t.gate.backendEvent('response.completed');
		await t.elapse(GATE_SETTLE_MS);
		expect(t.requests()).toBe(2);
	});

	it('treats a backend error event like a top-level one, but not a tool result’s request', async () => {
		const t = setup();
		t.gate.request();
		t.gate.backendEvent('error');
		await t.elapse(GATE_SETTLE_MS);
		expect(t.requests()).toBe(2);
		t.gate.backendEvent('response.created');
		t.gate.backendEvent('response.completed');
		t.gate.expect();
		t.gate.error();
		await t.elapse(GATE_SETTLE_MS);
		expect(t.requests()).toBe(2);
	});

	it('keeps the input waiting when the request could not be sent, and tries again', async () => {
		let ok = false;
		let tries = 0;
		const waits: { ms: number; resolve: () => void }[] = [];
		const gate = new ResponseGate({
			request: () => {
				tries++;
				return ok;
			},
			toolsRunning: () => 0,
			sleep: (ms) => new Promise<void>((resolve) => waits.push({ ms, resolve }))
		});
		gate.request();
		expect(tries).toBe(1);
		ok = true;
		waits.find((w) => w.ms === GATE_SETTLE_MS)!.resolve();
		await Promise.resolve();
		await Promise.resolve();
		expect(tries).toBe(2);
		// Sent now: a response that starts takes it, nothing more is asked.
		gate.backendEvent('response.created');
		gate.backendEvent('response.completed');
		expect(waits.filter((w) => w.ms === GATE_SETTLE_MS)).toHaveLength(1);
	});

	it('asks again when its own request never starts a response', async () => {
		const t = setup();
		t.gate.request();
		expect(t.requests()).toBe(1);
		await t.elapse(GATE_MAX_WAIT_MS);
		expect(t.requests()).toBe(2);
		// A tool result's request is not retried for typed input.
		t.gate.backendEvent('response.created');
		t.gate.backendEvent('response.completed');
		t.gate.expect();
		await t.elapse(GATE_MAX_WAIT_MS);
		await t.elapse(GATE_MAX_WAIT_MS);
		expect(t.requests()).toBe(2);
	});

	it('gives up after three requests for one input that never start a response', async () => {
		const t = setup();
		t.gate.request();
		t.gate.error();
		await t.elapse(GATE_SETTLE_MS);
		// Each unanswered request is asked again after the longest wait, up to the limit.
		for (let i = 0; i < 8; i++) await t.elapse(GATE_MAX_WAIT_MS);
		expect(t.requests()).toBe(3);
		expect(t.waits).toHaveLength(0);
		expect(t.warnings).toEqual([expect.stringContaining('giving up')]);
		// New input starts counting again.
		t.gate.request();
		expect(t.requests()).toBe(4);
	});

	it('gives new input its own budget while a refused request settles', async () => {
		const t = setup();
		t.gate.request();
		t.gate.error();
		await t.elapse(GATE_SETTLE_MS);
		t.gate.error();
		await t.elapse(GATE_SETTLE_MS);
		expect(t.requests()).toBe(3);
		// Refused a third time; new input arrives before the settle ends.
		t.gate.error();
		t.gate.request();
		expect(t.requests()).toBe(4);
		expect(t.warnings).toEqual([]);
	});

	it('asks nothing after the session ended', async () => {
		const t = setup();
		t.gate.request();
		t.gate.cancel();
		await t.elapse(GATE_MAX_WAIT_MS);
		t.gate.request();
		// Its own longest-wait timer would reach the send: the ended session stops it.
		await t.elapse(GATE_MAX_WAIT_MS);
		await t.elapse(GATE_SETTLE_MS);
		expect(t.requests()).toBe(1);
	});

	it('asks anyway when a response never reports its end', async () => {
		const t = setup();
		t.gate.backendEvent('response.created');
		t.gate.request();
		await t.elapse(GATE_MAX_WAIT_MS);
		expect(t.requests()).toBe(1);
		// Not stuck afterwards either.
		t.gate.backendEvent('response.created');
		t.gate.backendEvent('response.completed');
		t.gate.request();
		expect(t.requests()).toBe(2);
	});

	it('lets an old longest-wait timer do nothing once the input was answered', async () => {
		const t = setup();
		t.gate.backendEvent('response.created');
		t.gate.request();
		t.gate.backendEvent('response.completed');
		await t.elapse(GATE_SETTLE_MS);
		expect(t.requests()).toBe(1);
		t.gate.backendEvent('response.created');
		await t.elapse(GATE_MAX_WAIT_MS);
		expect(t.requests()).toBe(1);
	});
});
