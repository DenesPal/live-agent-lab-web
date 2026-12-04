import { describe, expect, it } from 'vitest';
import type { ToolCall } from '#lib/store/index.ts';
import { DELEGATION_NAME, markArgs } from '#lib/tools/delegation-mark.ts';
import { delegationTimelines } from './timeline';

function call(fields: Partial<ToolCall>): ToolCall {
	return {
		conversationId: 'c1',
		callId: 'x',
		name: 'web_search',
		kind: 'builtin',
		args: {},
		status: 'done',
		label: 'Searched the web',
		startMs: 0,
		// Work belongs to the delegation it names.
		delegationId: 'd1',
		...fields
	};
}

const mark = (
	id: string,
	startMs: number,
	rest: Parameters<typeof markArgs>[0] extends infer T ? Partial<T> : never = {}
) =>
	call({
		callId: `delegation-${id}`,
		name: DELEGATION_NAME,
		label: 'Handed to the reasoning model',
		args: markArgs({ id, ...rest }),
		delegationId: undefined,
		startMs,
		endMs: startMs
	});
const reply = (id: string, startMs: number, delegationId = 'd1') =>
	call({
		delegationId,
		callId: `${id}.reply`,
		name: 'reasoning.reply',
		label: 'Reasoning model replied',
		result: { text: 'Answer' },
		startMs,
		endMs: startMs
	});
const typed = (startMs: number) =>
	call({
		callId: `user-input-${startMs}`,
		name: 'user.input',
		kind: 'function',
		delegationId: undefined,
		startMs
	});

describe('delegationTimelines', () => {
	it('lays out a delegation with tool calls, from its start, under the final reply', () => {
		const timelines = delegationTimelines([
			mark('d1', 10_000, {
				speechEndMs: 9_600,
				voiceMs: 11_200,
				answerMs: 22_400,
				offsetMs: 9_000
			}),
			call({ callId: 'ws1', label: 'Searched the web', startMs: 12_000, endMs: 16_100 }),
			call({
				callId: 'dm1',
				name: 'draw_mermaid',
				kind: 'function',
				label: 'Drew a diagram on the whiteboard',
				startMs: 17_000,
				endMs: 17_300
			}),
			reply('m1', 21_800)
		]);
		expect([...timelines.keys()]).toEqual(['m1.reply']);
		const t = timelines.get('m1.reply')!;
		expect(t.startMs).toBe(10_000);
		expect(t.replyMs).toBe(11_800);
		expect(t.voiceMs).toBe(12_400);
		expect(t.steps).toEqual([
			{ key: 'speech', label: 'Your last words arrived', atMs: -400 },
			{ key: 'handed', label: 'Handed to the reasoning model', atMs: 0 },
			{ key: 'voice', label: 'Voice began speaking', atMs: 1_200 },
			{ key: 'ws1', label: 'Searched the web', atMs: 2_000, tookMs: 4_100 },
			{ key: 'dm1', label: 'Drew a diagram on the whiteboard', atMs: 7_000, tookMs: 300 },
			{ key: 'm1.reply', label: 'Reasoning model replied', atMs: 11_800 },
			{ key: 'answer', label: 'Voice began the answer', atMs: 12_400 }
		]);
	});

	it('works without tool calls: a handover, a reply and the voice', () => {
		const timelines = delegationTimelines([
			mark('d1', 5_000, { voiceMs: 5_900, answerMs: 9_000 }),
			reply('m1', 8_000)
		]);
		const t = timelines.get('m1.reply')!;
		expect(t.steps.map((s) => [s.key, s.atMs])).toEqual([
			['handed', 0],
			['voice', 900],
			['m1.reply', 3_000],
			['answer', 4_000]
		]);
		// No words of the user had arrived: no step for them.
		expect(t.steps.some((s) => s.key === 'speech')).toBe(false);
	});

	it('shows only what has happened so far', () => {
		const t = delegationTimelines([
			mark('d1', 1_000),
			call({ callId: 'ws1', label: 'Searching the web…', status: 'running', startMs: 1_500 })
		]).get('ws1')!;
		expect(t.steps).toEqual([
			{ key: 'handed', label: 'Handed to the reasoning model', atMs: 0 },
			{ key: 'ws1', label: 'Searching the web', atMs: 500 }
		]);
		expect(t.replyMs).toBeUndefined();
		expect(t.voiceMs).toBeUndefined();
	});

	it('marks a failed call', () => {
		const t = delegationTimelines([
			mark('d1', 0),
			call({
				callId: 'g1',
				kind: 'mcp',
				label: 'github.issue_read…',
				status: 'error',
				error: 'Not found',
				startMs: 100,
				endMs: 700
			}),
			reply('m1', 1_000)
		]).get('m1.reply')!;
		expect(t.steps.find((s) => s.key === 'g1')).toMatchObject({
			label: 'github.issue_read (failed)',
			failed: true,
			tookMs: 600
		});
	});

	it('keeps each delegation to its own work, and leaves typed messages out', () => {
		const timelines = delegationTimelines([
			mark('d1', 1_000),
			reply('m1', 3_000),
			mark('d2', 10_000),
			call({ callId: 'ws2', delegationId: 'd2', startMs: 11_000, endMs: 12_000 }),
			reply('m2', 14_000, 'd2'),
			typed(20_000),
			// Typed input has no delegation: its work is nobody's timeline.
			call({ callId: 'ws3', delegationId: undefined, startMs: 21_000, endMs: 22_000 }),
			{ ...reply('m3', 23_000), delegationId: undefined }
		]);
		expect([...timelines.keys()].sort()).toEqual(['m1.reply', 'm2.reply']);
		expect(timelines.get('m1.reply')!.steps.map((s) => s.key)).toEqual(['handed', 'm1.reply']);
		expect(timelines.get('m2.reply')!.steps.map((s) => s.key)).toEqual([
			'handed',
			'ws2',
			'm2.reply'
		]);
	});

	it('keeps a delegation’s late work when a message was typed meanwhile', () => {
		const t = delegationTimelines([
			mark('d1', 1_000),
			call({ callId: 'ws1', startMs: 2_000, endMs: 3_000 }),
			typed(4_000),
			call({ callId: 'ws2', startMs: 5_000, endMs: 6_000 }),
			reply('m1', 8_000)
		]).get('m1.reply')!;
		expect(t.steps.map((s) => s.key)).toEqual(['handed', 'ws1', 'ws2', 'm1.reply']);
	});

	it('keeps overlapping delegations apart, whichever started first', () => {
		const timelines = delegationTimelines([
			mark('d1', 1_000),
			mark('d2', 2_000),
			call({ callId: 'a', delegationId: 'd1', startMs: 2_500, endMs: 3_000 }),
			reply('m2', 4_000, 'd2'),
			reply('m1', 6_000, 'd1')
		]);
		expect(timelines.get('m1.reply')!.steps.map((s) => s.key)).toEqual(['handed', 'a', 'm1.reply']);
		expect(timelines.get('m2.reply')!.steps.map((s) => s.key)).toEqual(['handed', 'm2.reply']);
	});

	it('uses the last reply when a delegation has several, and hides the sources line', () => {
		const t = delegationTimelines([
			mark('d1', 0, { answerMs: 6_000 }),
			reply('m1', 2_000),
			call({ callId: 'm1.sources', name: 'web_search.sources', label: 'Sources', startMs: 2_100 }),
			reply('m2', 5_000)
		]);
		expect([...t.keys()]).toEqual(['m2.reply']);
		const steps = t.get('m2.reply')!.steps;
		expect(steps.map((s) => s.key)).toEqual(['handed', 'm1.reply', 'm2.reply', 'answer']);
		expect(t.get('m2.reply')!.replyMs).toBe(5_000);
	});

	it('reports the voice’s first words when no reply was seen', () => {
		const t = delegationTimelines([
			mark('d1', 0, { voiceMs: 700 }),
			call({
				callId: 'k1',
				kind: 'function',
				name: 'save_memory',
				label: 'Saved',
				startMs: 300,
				endMs: 400
			})
		]).get('k1')!;
		expect(t.voiceMs).toBe(700);
		expect(t.replyMs).toBeUndefined();
	});

	it('has no timeline for a delegation with no work yet, or for none at all', () => {
		expect(delegationTimelines([mark('d1', 1_000)]).size).toBe(0);
		expect(delegationTimelines([reply('m1', 1_000), call({ callId: 'a' })]).size).toBe(0);
		expect(delegationTimelines([]).size).toBe(0);
	});

	it('shows one step when the voice’s first words were the answer', () => {
		const t = delegationTimelines([
			mark('d1', 0, { voiceMs: 4_000, answerMs: 4_000 }),
			reply('m1', 3_000)
		]).get('m1.reply')!;
		expect(t.steps.map((s) => s.key)).toEqual(['handed', 'm1.reply', 'answer']);
		expect(t.voiceMs).toBe(4_000);
	});

	it('ignores an answer stamped before the newest reply, and shows no duration for an instant line', () => {
		const t = delegationTimelines([
			mark('d1', 0, { voiceMs: 500, answerMs: 3_000 }),
			reply('m1', 2_000),
			call({
				callId: 'req',
				name: 'client.request',
				label: 'Reasoning model request failed',
				status: 'error',
				startMs: 4_000,
				endMs: 4_000
			}),
			reply('m2', 8_000)
		]).get('m2.reply')!;
		// The voice spoke after the first reply; nothing is known of it after the last.
		expect(t.steps.map((s) => s.key)).toEqual(['handed', 'voice', 'm1.reply', 'req', 'm2.reply']);
		expect(t.steps.find((s) => s.key === 'req')).not.toHaveProperty('tookMs');
		// Not the 0.5 s of the first words: that isn't how long the final answer took to be spoken.
		expect(t.voiceMs).toBeUndefined();
	});
});
