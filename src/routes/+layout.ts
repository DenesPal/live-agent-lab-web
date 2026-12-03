import { conversations } from '#lib/state/conversations.svelte.ts';
import { live } from '#lib/state/live.svelte.ts';
import { projects } from '#lib/state/projects.svelte.ts';
import { settings } from '#lib/state/settings.svelte.ts';
import { ui } from '#lib/state/ui.svelte.ts';
import type { LayoutLoad } from './$types';

// Static SPA: everything renders in the browser (docs/architecture.md §9).
export const ssr = false;
export const prerender = false;

export const load: LayoutLoad = async () => {
	await Promise.all([
		settings.loaded ? undefined : settings.load(),
		ui.loaded ? undefined : ui.load(),
		conversations.loaded ? undefined : conversations.init(),
		projects.loaded ? undefined : projects.refresh()
	]);
	// After repair: summarise what a reload cut off, in the background (once per page load).
	if (!settings.error) void live.summariseRepaired(settings.current);
	return {};
};
