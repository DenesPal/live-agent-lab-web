import { settings } from '#lib/state/settings.svelte.ts';
import type { LayoutLoad } from './$types';

// Static SPA: everything renders in the browser (docs/architecture.md §9).
export const ssr = false;
export const prerender = false;

export const load: LayoutLoad = async () => {
	if (!settings.loaded) await settings.load();
	return {};
};
