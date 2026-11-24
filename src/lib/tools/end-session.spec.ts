import type { JsonValue } from '#lib/store/index.ts';
import { describe, expect, it } from 'vitest';
import { assembleSessionConfig, type PromptContext } from '#lib/prompts/assemble.ts';
import { DEFAULT_SETTINGS, defaultProject } from '#lib/store/index.ts';
import { ToolError } from './registry';
import { END_SESSION_DEFINITION, endSessionTool } from './end-session';

describe('end_session', () => {
	it('is a strict function tool without arguments', () => {
		expect(END_SESSION_DEFINITION).toMatchObject({
			type: 'function',
			name: 'end_session',
			strict: true,
			parameters: { properties: {}, required: [], additionalProperties: false }
		});
	});

	it('asks to end the session and tells the model to say goodbye', async () => {
		let ended = 0;
		const tool = endSessionTool({ end: () => ended++ });
		expect(tool.label({})).toBe('Ending the session…');
		const result = (await tool.run({})) as { ending: boolean; next: string };
		expect(ended).toBe(1);
		expect(result.ending).toBe(true);
		expect(result.next).toContain('goodbye');
	});
});

// What the models are told, because recognising the intention is theirs (#115):
// the voice prompt names the tool with several phrasings and with the look-alikes
// that must not end the session.
describe('end_session arguments', () => {
	it('ends only for an empty object', async () => {
		let ended = 0;
		const tool = endSessionTool({ end: () => ended++ });
		for (const bad of [{ unexpected: true }, null, 'x', [], 3] satisfies JsonValue[]) {
			expect(() => tool.run(bad)).toThrow(ToolError);
		}
		expect(ended).toBe(0);
		await tool.run({});
		expect(ended).toBe(1);
	});
});

describe('end_session prompts', () => {
	const ctx: PromptContext = {
		settings: DEFAULT_SETTINGS,
		project: defaultProject(),
		globalMemory: '',
		projectMemory: '',
		tools: [endSessionTool({ end: () => {} }).spec]
	};
	const config = assembleSessionConfig(ctx);
	const voice = config.instructions;
	const backend = (config.delegation as { responses: { instructions: string } }).responses
		.instructions;

	it('names the tool in both prompts and offers it to the backend', () => {
		expect(voice).toContain('end_session');
		expect(backend).toContain('end_session');
		expect(JSON.stringify(config.delegation)).toContain('"name":"end_session"');
	});

	it.each([
		'end the session',
		'close the session',
		'stop listening',
		"that's all, bye",
		"we're done for today",
		'hang up',
		'viszlát'
	])('gives "%s" as a way to say it', (phrase) => {
		expect(voice).toContain(phrase);
	});

	it.each([
		'"stop" or "wait" while you are talking',
		'close issue 12',
		"that's all for this issue"
	])('names %s as not ending the session', (phrase) => {
		expect(voice).toContain(phrase);
	});

	// #122: the voice model has no tool of its own, so saying "ending the session" ends nothing.
	it('tells the voice model it cannot end the session itself and must hand it over', () => {
		expect(voice).toContain('You cannot end the session yourself');
		expect(voice).toContain('saying goodbye or "ending the session" does nothing');
		expect(voice).toContain('hand it to the backend at once');
		expect(voice).toContain('before you say anything about leaving');
		expect(voice).toContain('hand it over again');
	});

	it('tells the backend to call it even after the voice model said it is ending', () => {
		expect(backend).toContain('including when the voice assistant has already said');
		expect(JSON.stringify(config.delegation)).toContain('Call it even if the voice assistant');
	});

	it('tells both models to ask when it is unclear', () => {
		expect(voice).toContain('ask first');
		expect(backend).toContain('ask "Shall I end the session?"');
	});
});
