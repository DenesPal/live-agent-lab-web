// The global usage totals shown in Settings (#124). The counting itself happens
// in the Store, when a session ends and as the stop hook's calls are recorded;
// this only reads them and resets them.
import { emptyUsageTotals, getStore, type UsageTotals } from '#lib/store/index.ts';

class UsageTotalsState {
	totals = $state.raw<UsageTotals>(emptyUsageTotals());
	loaded = $state(false);
	/** Set when the totals couldn't be read or reset. */
	error = $state<string | undefined>();

	/** Never throws: a broken store leaves the last totals and sets `error`. */
	async refresh(): Promise<void> {
		try {
			this.totals = await getStore().getUsageTotals();
			this.error = undefined;
		} catch (e) {
			this.error = e instanceof Error ? e.message : String(e);
		}
		this.loaded = true;
	}

	/** Starts a new count; throws when the store fails (the page says so). */
	async reset(): Promise<void> {
		this.totals = await getStore().resetUsageTotals(Date.now());
		this.error = undefined;
	}

	/** After Clear all data: empty without a read. */
	forget(): void {
		this.totals = emptyUsageTotals();
		this.error = undefined;
	}
}

export const usageTotals = new UsageTotalsState();
