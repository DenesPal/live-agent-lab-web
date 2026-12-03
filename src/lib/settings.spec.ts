import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '#lib/store/index.ts';
import { withDefaults } from '#lib/store/types.ts';
import { apiBaseProblem, missingForSession, normalizeSettings } from './settings.ts';
import { redactSecret, redactText } from './redact.ts';

describe('normalizeSettings', () => {
	it('trims fields and strips trailing slashes from the API base', () => {
		const s = normalizeSettings({
			...DEFAULT_SETTINGS,
			openaiKey: '  key  ',
			apiBase: 'https://example.test/// '
		});
		expect(s.openaiKey).toBe('key');
		expect(s.apiBase).toBe('https://example.test');
	});

	it('keeps the web search switch as it is', () => {
		expect(normalizeSettings({ ...DEFAULT_SETTINGS, webSearch: false }).webSearch).toBe(false);
		expect(normalizeSettings(DEFAULT_SETTINGS).webSearch).toBe(true);
	});
});

describe('delegation mode and service tier (#138)', () => {
	it('default to Responses and the project default tier, also for settings saved before', () => {
		expect(DEFAULT_SETTINGS).toMatchObject({ delegationMode: 'responses', serviceTier: '' });
		const { delegationMode: a, serviceTier: b, ...saved } = DEFAULT_SETTINGS;
		void [a, b];
		expect(withDefaults(saved)).toMatchObject({ delegationMode: 'responses', serviceTier: '' });
		expect(withDefaults({ delegationMode: 'client', serviceTier: 'priority' })).toMatchObject({
			delegationMode: 'client',
			serviceTier: 'priority'
		});
	});

	it('fall back to the defaults for a value nobody offers, on read and on save', () => {
		const odd = { delegationMode: 'quantum', serviceTier: 'turbo' } as unknown as Partial<
			typeof DEFAULT_SETTINGS
		>;
		expect(withDefaults(odd)).toMatchObject({ delegationMode: 'responses', serviceTier: '' });
		expect(normalizeSettings({ ...DEFAULT_SETTINGS, ...odd })).toMatchObject({
			delegationMode: 'responses',
			serviceTier: ''
		});
		expect(
			normalizeSettings({ ...DEFAULT_SETTINGS, delegationMode: 'client', serviceTier: 'priority' })
		).toMatchObject({ delegationMode: 'client', serviceTier: 'priority' });
	});
});

describe('whiteboard setting (#136)', () => {
	it('is on by default, also for settings saved before it existed, and survives normalizing', () => {
		expect(DEFAULT_SETTINGS.whiteboard).toBe(true);
		const { whiteboard: _, ...saved } = DEFAULT_SETTINGS;
		void _;
		expect(withDefaults(saved).whiteboard).toBe(true);
		expect(withDefaults({ whiteboard: false }).whiteboard).toBe(false);
		expect(normalizeSettings({ ...DEFAULT_SETTINGS, whiteboard: false }).whiteboard).toBe(false);
	});
});

describe('conversation language', () => {
	it('falls back to English when blank, and keeps a chosen language', () => {
		expect(normalizeSettings({ ...DEFAULT_SETTINGS, conversationLanguage: '  ' })).toMatchObject({
			conversationLanguage: 'English'
		});
		expect(
			normalizeSettings({ ...DEFAULT_SETTINGS, conversationLanguage: ' Hungarian ' })
				.conversationLanguage
		).toBe('Hungarian');
	});
});

describe('missingForSession', () => {
	it('asks for the key by default', () => {
		expect(missingForSession(DEFAULT_SETTINGS)).toEqual(['OpenAI API key']);
	});
	it('is empty when the key is set', () => {
		expect(missingForSession({ ...DEFAULT_SETTINGS, openaiKey: 'x' })).toEqual([]);
	});
	it('reports blank required fields', () => {
		expect(
			missingForSession({ ...DEFAULT_SETTINGS, openaiKey: 'x', voiceModel: ' ', apiBase: '' })
		).toEqual(['voice model', 'API base URL']);
	});
});

// Fake values, built at runtime so secret scanners don't flag the source.
const fakeKey = ['sk', 'proj', 'abcdefghijklmnop1234'].join('-');
const fakePat = ['github', 'pat', 'ABCDEFGHIJKLMNOP9876'].join('_');
const fakeGhp = ['ghp', 'abcdefghij5678'].join('_');

describe('redaction', () => {
	it('keeps only the last four characters', () => {
		expect(redactSecret(fakeKey)).toBe('sk-…1234');
		expect(redactSecret(fakePat)).toBe('github_pat_…9876');
		expect(redactSecret('short')).toBe('…');
		expect(redactSecret('')).toBe('');
	});
	it('redacts secrets inside text', () => {
		const out = redactText(`Authorization: Bearer ${fakeKey} and ${fakeGhp}`);
		expect(out).toBe('Authorization: Bearer sk-…1234 and …5678');
	});
});

describe('apiBaseProblem', () => {
	it('accepts https and local http', () => {
		expect(apiBaseProblem('https://api.openai.com')).toBeUndefined();
		expect(apiBaseProblem('http://localhost:8787')).toBeUndefined();
		expect(apiBaseProblem('http://127.0.0.1:8787')).toBeUndefined();
	});
	it('rejects plain http elsewhere and junk', () => {
		expect(apiBaseProblem('http://example.com')).toMatch(/https/);
		expect(apiBaseProblem('not a url')).toMatch(/not a valid URL/);
	});
});
