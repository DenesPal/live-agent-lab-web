import { describe, expect, it } from 'vitest';
import { Farewell, FAREWELL_MAX_MS, FAREWELL_QUIET_MS } from './farewell';

/** A manual clock: sleeps resolve when `advance` passes their time. */
function setup() {
	let now = 0;
	const sleeps: { at: number; resolve: () => void }[] = [];
	let ended = 0;
	const farewell = new Farewell({
		sleep: (ms) => new Promise<void>((resolve) => sleeps.push({ at: now + ms, resolve })),
		end: () => ended++
	});
	return {
		farewell,
		ended: () => ended,
		async advance(ms: number) {
			now += ms;
			for (const s of sleeps.filter((s) => s.at <= now)) {
				sleeps.splice(sleeps.indexOf(s), 1);
				s.resolve();
			}
			await Promise.resolve();
			await Promise.resolve();
		}
	};
}

describe('Farewell', () => {
	it('ends once the goodbye has been said and the words stop', async () => {
		const t = setup();
		t.farewell.request();
		t.farewell.resultSent();
		t.farewell.backendEvent('response.created');
		t.farewell.assistantWords();
		t.farewell.backendEvent('response.completed');
		await t.advance(FAREWELL_QUIET_MS - 1);
		expect(t.ended()).toBe(0);
		await t.advance(1);
		expect(t.ended()).toBe(1);
	});

	it('waits for the first words when the voice starts after the response is done', async () => {
		const t = setup();
		t.farewell.request();
		t.farewell.resultSent();
		t.farewell.backendEvent('response.created');
		t.farewell.backendEvent('response.completed');
		await t.advance(FAREWELL_QUIET_MS * 2);
		expect(t.ended()).toBe(0);
		t.farewell.assistantWords();
		await t.advance(FAREWELL_QUIET_MS);
		expect(t.ended()).toBe(1);
	});

	it('waits while the assistant keeps talking', async () => {
		const t = setup();
		t.farewell.request();
		t.farewell.resultSent();
		t.farewell.backendEvent('response.created');
		t.farewell.assistantWords();
		t.farewell.backendEvent('response.completed');
		await t.advance(FAREWELL_QUIET_MS - 100);
		t.farewell.assistantWords();
		await t.advance(FAREWELL_QUIET_MS - 100);
		expect(t.ended()).toBe(0);
		await t.advance(100);
		expect(t.ended()).toBe(1);
	});

	it('does not take the end of the response that made the call for the goodbye', async () => {
		const t = setup();
		t.farewell.request();
		t.farewell.resultSent();
		t.farewell.backendEvent('response.completed');
		await t.advance(FAREWELL_QUIET_MS * 2);
		expect(t.ended()).toBe(0);
		t.farewell.backendEvent('response.created');
		t.farewell.assistantWords();
		t.farewell.backendEvent('response.completed');
		await t.advance(FAREWELL_QUIET_MS);
		expect(t.ended()).toBe(1);
	});

	it('ends anyway when no goodbye response ever starts', async () => {
		const t = setup();
		t.farewell.request();
		t.farewell.resultSent();
		await t.advance(FAREWELL_MAX_MS - 1);
		expect(t.ended()).toBe(0);
		await t.advance(1);
		expect(t.ended()).toBe(1);
	});

	it('ends only once, whichever timer fires first', async () => {
		const t = setup();
		t.farewell.request();
		t.farewell.resultSent();
		t.farewell.backendEvent('response.created');
		t.farewell.assistantWords();
		t.farewell.backendEvent('response.completed');
		await t.advance(FAREWELL_MAX_MS);
		expect(t.ended()).toBe(1);
	});

	it('does nothing unless the tool was called and its result sent', async () => {
		const t = setup();
		t.farewell.resultSent();
		t.farewell.backendEvent('response.created');
		t.farewell.backendEvent('response.completed');
		t.farewell.assistantWords();
		await t.advance(FAREWELL_MAX_MS * 2);
		expect(t.ended()).toBe(0);
		// Called, but the result never went out (the session was gone).
		t.farewell.request();
		await t.advance(FAREWELL_MAX_MS * 2);
		expect(t.ended()).toBe(0);
	});

	it('stays quiet after the session ended some other way', async () => {
		const t = setup();
		t.farewell.request();
		t.farewell.resultSent();
		t.farewell.cancel();
		await t.advance(FAREWELL_MAX_MS * 2);
		expect(t.ended()).toBe(0);
	});
});
