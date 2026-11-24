import { describe, expect, it } from 'vitest';
import { GATE_SETTLE_MS, ResponseGate } from './response-gate';

function setup() {
	let requests = 0;
	const waits: { ms: number; resolve: () => void }[] = [];
	const gate = new ResponseGate({
		request: () => {
			requests++;
			return true;
		},
		sleep: (ms) => new Promise<void>((resolve) => waits.push({ ms, resolve }))
	});
	const settle = async () => {
		waits.shift()?.resolve();
		await Promise.resolve();
		await Promise.resolve();
	};
	return { gate, requests: () => requests, waits, settle };
}

describe('ResponseGate (#117)', () => {
	it('asks at once when no response is running', () => {
		const t = setup();
		t.gate.request();
		expect(t.requests()).toBe(1);
	});

	it('waits for a running response to finish, then asks', async () => {
		const t = setup();
		t.gate.backendEvent('response.created');
		t.gate.request();
		t.gate.request();
		expect(t.requests()).toBe(0);
		t.gate.backendEvent('response.completed');
		expect(t.waits.map((w) => w.ms)).toEqual([GATE_SETTLE_MS]);
		await t.settle();
		expect(t.requests()).toBe(1);
	});

	it('does not ask when the next response starts by itself (e.g. after a tool result)', async () => {
		const t = setup();
		t.gate.backendEvent('response.created');
		t.gate.request();
		t.gate.backendEvent('response.completed');
		t.gate.backendEvent('response.created');
		await t.settle();
		t.gate.backendEvent('response.completed');
		expect(t.requests()).toBe(0);
		expect(t.waits).toHaveLength(0);
	});

	it('asks after a failed or incomplete response too, but not after the session ended', async () => {
		const t = setup();
		t.gate.backendEvent('response.created');
		t.gate.request();
		t.gate.backendEvent('response.failed');
		await t.settle();
		expect(t.requests()).toBe(1);

		t.gate.backendEvent('response.created');
		t.gate.request();
		t.gate.backendEvent('response.incomplete');
		t.gate.cancel();
		await t.settle();
		expect(t.requests()).toBe(1);
	});
});
