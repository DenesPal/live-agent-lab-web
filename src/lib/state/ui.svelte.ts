// Interface preferences of this browser, loaded once from the Store (#158).
import { DEFAULT_UI_PREFS, getStore } from '#lib/store/index.ts';

class UiState {
	/** The left sidebar is hidden on wide screens. */
	sidebarHidden = $state(DEFAULT_UI_PREFS.sidebarHidden);
	loaded = $state(false);

	/** Never throws: when the storage is broken the defaults stay (settings shows the error). */
	async load(): Promise<void> {
		try {
			this.sidebarHidden = (await getStore().getUiPrefs()).sidebarHidden;
		} catch {
			this.sidebarHidden = DEFAULT_UI_PREFS.sidebarHidden;
		}
		this.loaded = true;
	}

	/** Takes effect at once; a failed save only means the choice isn't remembered. */
	async setSidebarHidden(hidden: boolean): Promise<void> {
		this.sidebarHidden = hidden;
		try {
			await getStore().saveUiPrefs({ sidebarHidden: hidden });
		} catch {
			// Not remembered across reloads; nothing else depends on it.
		}
	}

	/** After "delete all data": back to the defaults, in memory only (the store was cleared). */
	forget(): void {
		this.sidebarHidden = DEFAULT_UI_PREFS.sidebarHidden;
	}
}

export const ui = new UiState();
