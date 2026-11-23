import { afterEach, describe, expect, it } from 'vitest';
import { IDLE, type RecorderSnapshot } from '#lib/conversation/recorder.ts';
import { live } from './live.svelte.ts';

const shown = (status: RecorderSnapshot['status'], id = 'c1'): RecorderSnapshot => ({
	...IDLE,
	status,
	conversation: { id, projectId: 'p', startedAt: 1, endedAt: 2, endReason: 'stopped' }
});

afterEach(() => {
	live.snapshot = IDLE;
	live.projectId = undefined;
});

describe('live.forget', () => {
	it('clears the pane when it still shows the stopped conversation that was deleted', () => {
		live.snapshot = shown('ended');
		live.projectId = 'p';

		live.forget('c1');

		expect(live.snapshot).toBe(IDLE);
		expect(live.projectId).toBeUndefined();
	});

	it('leaves the pane alone for another conversation', () => {
		const snapshot = shown('ended', 'c2');
		live.snapshot = snapshot;
		live.projectId = 'p';

		live.forget('c1');

		expect(live.snapshot).toBe(snapshot);
		expect(live.projectId).toBe('p');
	});

	it('never clears a conversation that is running', () => {
		const snapshot = shown('live');
		live.snapshot = snapshot;

		live.forget('c1');

		expect(live.snapshot).toBe(snapshot);
	});
});
