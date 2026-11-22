import { conversations } from '#lib/state/conversations.svelte.ts';
import { projects } from '#lib/state/projects.svelte.ts';
import { settings } from '#lib/state/settings.svelte.ts';
import type { LayoutLoad } from './$types';

// Static SPA: everything renders in the browser (docs/architecture.md §9).
export const ssr = false;
export const prerender = false;

export const load: LayoutLoad = async () => {
	await Promise.all([
		settings.loaded ? undefined : settings.load(),
		conversations.loaded ? undefined : conversations.init(),
		projects.loaded ? undefined : projects.refresh()
	]);
	return {};
};
