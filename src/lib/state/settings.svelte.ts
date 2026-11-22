// App-wide settings state, loaded once from the Store.
import { missingForSession } from '#lib/settings.ts';
import { DEFAULT_SETTINGS, getStore, type Settings } from '#lib/store/index.ts';

class SettingsState {
	current = $state<Settings>({ ...DEFAULT_SETTINGS });
	loaded = $state(false);
	missing = $derived(missingForSession(this.current));
	ready = $derived(this.missing.length === 0);

	async load(): Promise<Settings> {
		this.current = await getStore().getSettings();
		this.loaded = true;
		return this.current;
	}

	async save(next: Settings): Promise<void> {
		await getStore().saveSettings(next);
		this.current = { ...next };
	}

	async clearAll(): Promise<void> {
		await getStore().clearAll();
		this.current = { ...DEFAULT_SETTINGS };
	}
}

export const settings = new SettingsState();
