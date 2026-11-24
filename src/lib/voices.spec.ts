import { describe, expect, it } from 'vitest';
import { VOICES, voiceOptions } from './voices.ts';

describe('voiceOptions', () => {
	it('lists the built-in voices without duplicates', () => {
		expect(new Set(VOICES).size).toBe(VOICES.length);
		expect(VOICES).toContain('marin');
		expect(VOICES).toContain('willow');
		expect(VOICES).toHaveLength(38);
		expect(voiceOptions('').voices).toEqual(VOICES);
	});

	it('has no extra entry for the provider default or a listed voice', () => {
		expect(voiceOptions('').current).toBeUndefined();
		expect(voiceOptions('   ').current).toBeUndefined();
		expect(voiceOptions('marin').current).toBeUndefined();
		expect(voiceOptions(' cedar ').current).toBeUndefined();
	});

	it('keeps a voice that is not in the list', () => {
		expect(voiceOptions('my-voice').current).toBe('my-voice');
		expect(voiceOptions(' my-voice ').current).toBe('my-voice');
	});
});
