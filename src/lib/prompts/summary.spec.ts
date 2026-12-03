import { describe, expect, it } from 'vitest';
import type { ToolCall, TranscriptFragment } from '#lib/store/index.ts';
import { transcriptText } from './summary';

const call = (fields: Partial<ToolCall>): ToolCall => ({
	conversationId: 'c1',
	callId: 'x',
	name: 'save_memory',
	kind: 'function',
	args: { a: 1 },
	status: 'done',
	label: 'Saved',
	startMs: 1,
	...fields
});

describe('transcriptText', () => {
	it('puts tool calls where they happened, without the reasoning model’s spoken answers', () => {
		const fragments: TranscriptFragment[] = [
			{ conversationId: 'c1', seq: 0, speaker: 'user', startMs: 0, endMs: 0, text: 'Hi' },
			{ conversationId: 'c1', seq: 1, speaker: 'assistant', startMs: 3, endMs: 3, text: 'Hello' }
		];
		const toolCalls = [
			call({}),
			call({ callId: 'r', name: 'reasoning.reply', startMs: 2, result: { text: 'Hello' } })
		];
		expect(transcriptText(fragments, toolCalls)).toBe(
			'User: Hi\n[tool save_memory done] {"a":1}\nAssistant: Hello'
		);
	});

	it('leaves out the delegation marks: they are timings, not tool calls (#157)', () => {
		const mark = call({ name: 'session.delegation', args: { id: 'd1', speechEndMs: 5 } });
		expect(transcriptText([], [mark])).toBe('');
	});

	it('writes what the user typed as their own line, without image previews', () => {
		const args = {
			text: 'The id is ABC-12',
			images: [{ name: 'a.png', thumb: 'data:image/jpeg;base64,QQ' }]
		};
		const text = transcriptText([], [call({ name: 'user.input', args })]);
		expect(text).toBe('User (typed): "The id is ABC-12" [1 image]');
	});
});
