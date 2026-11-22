import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '#lib/store/index.ts';
import { buildSessionConfig } from './session';
import { DEFAULT_VOICE_PROMPT } from './voice';

describe('buildSessionConfig', () => {
	it('uses the voice model and the default persona', () => {
		expect(buildSessionConfig(DEFAULT_SETTINGS)).toEqual({
			model: 'gpt-live-1.1',
			instructions: DEFAULT_VOICE_PROMPT
		});
	});

	it('adds language, global instructions and voice when set', () => {
		const config = buildSessionConfig({
			...DEFAULT_SETTINGS,
			voiceModel: 'gpt-live-x',
			conversationLanguage: 'Hungarian',
			globalInstructions: '  Be brief. ',
			voice: 'marin'
		});
		expect(config.model).toBe('gpt-live-x');
		expect(config.voice).toBe('marin');
		expect(config.instructions).toContain('Speak Hungarian');
		expect(config.instructions).toContain("User's standing instructions:\nBe brief.");
	});
});
