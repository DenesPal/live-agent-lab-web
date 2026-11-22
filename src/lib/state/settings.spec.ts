import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryStore } from '#lib/store/memory.ts';
import { DEFAULT_SETTINGS, setStoreForTesting, type Store } from '#lib/store/index.ts';
import { settings } from './settings.svelte.ts';

afterEach(() => setStoreForTesting(undefined));

describe('SettingsState', () => {
	it('loads, saves and clears, keeping ready/missing in sync', async () => {
		setStoreForTesting(createMemoryStore());
		await settings.load();
		expect(settings.ready).toBe(false);
		expect(settings.missing).toEqual(['OpenAI API key']);

		await settings.save({ ...DEFAULT_SETTINGS, openaiKey: 'k' });
		expect(settings.ready).toBe(true);
		await settings.load();
		expect(settings.current.openaiKey).toBe('k');

		await settings.clearAll();
		expect(settings.current).toEqual(DEFAULT_SETTINGS);
		expect(settings.ready).toBe(false);
	});

	it('falls back to defaults and reports a broken store without throwing', async () => {
		const fake = ['sk', 'proj', 'abcdefghijklmnop1234'].join('-');
		const broken: Store = {
			...createMemoryStore(),
			getSettings: () => Promise.reject(new Error(`open failed for ${fake}`))
		};
		setStoreForTesting(broken);
		await expect(settings.load()).resolves.toEqual(DEFAULT_SETTINGS);
		expect(settings.loaded).toBe(true);
		expect(settings.error).toMatch(/Browser storage is unavailable/);
		expect(settings.error).not.toContain(fake);
	});
});
