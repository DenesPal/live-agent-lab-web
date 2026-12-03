// App-wide settings state, loaded once from the Store.
import { redactText } from '#lib/redact.ts';
import { missingForSession } from '#lib/settings.ts';
import { memory } from './memory.svelte.ts';
import { ui } from './ui.svelte.ts';
import { DEFAULT_SETTINGS, getStore, type Settings } from '#lib/store/index.ts';

export function errorText(e: unknown): string {
	return redactText(e instanceof Error ? e.message : String(e));
}

class SettingsState {
	current = $state<Settings>({ ...DEFAULT_SETTINGS });
	loaded = $state(false);
	/** Set when the browser storage couldn't be opened; the app runs on defaults. */
	error = $state<string | undefined>();
	missing = $derived(missingForSession(this.current));
	ready = $derived(this.missing.length === 0);

	/** Never throws: a broken store leaves the defaults in place and sets `error`. */
	async load(): Promise<Settings> {
		try {
			this.current = await getStore().getSettings();
			this.error = undefined;
		} catch (e) {
			this.current = { ...DEFAULT_SETTINGS };
			this.error = `Browser storage is unavailable: ${errorText(e)}`;
		}
		this.loaded = true;
		return this.current;
	}

	async save(next: Settings): Promise<void> {
		await getStore().saveSettings(next);
		this.current = { ...next };
		this.error = undefined;
	}

	async clearAll(): Promise<void> {
		await getStore().clearAll();
		memory.forget();
		ui.forget();
		this.current = { ...DEFAULT_SETTINGS };
		this.error = undefined;
	}
}

export const settings = new SettingsState();
