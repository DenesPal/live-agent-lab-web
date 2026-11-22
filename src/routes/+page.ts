import { redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { live } from '#lib/state/live.svelte.ts';
import { projects } from '#lib/state/projects.svelte.ts';
import type { PageLoad } from './$types';

// `/` opens the live conversation's project, or the first project.
export const load: PageLoad = async ({ parent }) => {
	await parent();
	const projectId = (live.active ? live.projectId : undefined) ?? projects.list[0]?.id;
	if (!projectId) await projects.refresh();
	redirect(307, resolve('/p/[projectId]', { projectId: projectId ?? projects.list[0].id }));
};
