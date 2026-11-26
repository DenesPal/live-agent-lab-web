import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '#lib/store/index.ts';
import { DEFAULT_LANGUAGE, LANGUAGES, languageChoices } from './languages.ts';

describe('languages', () => {
	it('defaults to English, which is in the list', () => {
		expect(DEFAULT_LANGUAGE).toBe('English');
		expect(DEFAULT_SETTINGS.conversationLanguage).toBe(DEFAULT_LANGUAGE);
		expect(LANGUAGES[0]).toBe(DEFAULT_LANGUAGE);
		expect(LANGUAGES).toContain('Hungarian');
	});

	it('lists each language once and has no blank entry', () => {
		expect(new Set(LANGUAGES).size).toBe(LANGUAGES.length);
		expect(LANGUAGES.every((l) => l.trim() === l && l !== '')).toBe(true);
	});

	it('offers the list as it is for a listed or blank value', () => {
		expect(languageChoices('German')).toEqual([...LANGUAGES]);
		expect(languageChoices('')).toEqual([...LANGUAGES]);
		expect(languageChoices('  ')).toEqual([...LANGUAGES]);
	});

	it('keeps a saved free-text value as an extra first choice', () => {
		expect(languageChoices('Hungarian (formal)')).toEqual(['Hungarian (formal)', ...LANGUAGES]);
	});
});
