// Interface preferences of this browser, loaded once from the Store (#158, #170).
import { clampSidebarWidth, DEFAULT_UI_PREFS, getStore } from '#lib/store/index.ts';

class UiState {
	/** The left sidebar is hidden on wide screens. */
	sidebarHidden = $state(DEFAULT_UI_PREFS.sidebarHidden);
	/** Width of the left sidebar on wide screens, in pixels. */
	sidebarWidth = $state(DEFAULT_UI_PREFS.sidebarWidth);
	loaded = $state(false);

	/** Never throws: when the storage is broken the defaults stay (settings shows the error). */
	async load(): Promise<void> {
		try {
			const prefs = await getStore().getUiPrefs();
			this.sidebarHidden = prefs.sidebarHidden;
			this.sidebarWidth = prefs.sidebarWidth;
		} catch {
			this.sidebarHidden = DEFAULT_UI_PREFS.sidebarHidden;
			this.sidebarWidth = DEFAULT_UI_PREFS.sidebarWidth;
		}
		this.loaded = true;
	}

	/** Takes effect at once; a failed save only means the choice isn't remembered. */
	async setSidebarHidden(hidden: boolean): Promise<void> {
		this.sidebarHidden = hidden;
		await this.save();
	}

	/** Takes effect at once. `save: false` is for the steps of a drag; the last one then calls `save()`. */
	async setSidebarWidth(width: number, save = true): Promise<void> {
		this.sidebarWidth = clampSidebarWidth(width);
		if (save) await this.save();
	}

	/** Remembers the current choices across reloads. Never throws. */
	async save(): Promise<void> {
		try {
			await getStore().saveUiPrefs({
				sidebarHidden: this.sidebarHidden,
				sidebarWidth: this.sidebarWidth
			});
		} catch {
			// Not remembered across reloads; nothing else depends on it.
		}
	}

	/** After "delete all data": back to the defaults, in memory only (the store was cleared). */
	forget(): void {
		this.sidebarHidden = DEFAULT_UI_PREFS.sidebarHidden;
		this.sidebarWidth = DEFAULT_UI_PREFS.sidebarWidth;
	}
}

export const ui = new UiState();
