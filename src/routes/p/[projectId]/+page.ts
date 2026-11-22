import { error } from '@sveltejs/kit';
import { projects } from '#lib/state/projects.svelte.ts';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ params, parent }) => {
	await parent();
	if (!projects.get(params.projectId)) await projects.refresh();
	if (!projects.get(params.projectId)) error(404, 'Project not found');
	return { projectId: params.projectId };
};
