import { error, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { live } from '#lib/state/live.svelte.ts';
import { getStore } from '#lib/store/index.ts';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ params, parent, depends }) => {
	// Startup repair (in the layout) must finish first, or a cut-off conversation shows as unfinished.
	await parent();
	depends('app:conversation');
	// The running conversation lives in the conversation pane, not the read-only view.
	if (live.active && live.snapshot.conversation?.id === params.id) redirect(307, resolve('/'));
	const store = getStore();
	const conversation = await store.getConversation(params.id);
	if (!conversation) error(404, 'Conversation not found');
	const [fragments, toolCalls, drafts, issueCards] = await Promise.all([
		store.listFragments(params.id),
		store.listToolCalls(params.id),
		store.listDrafts(params.id),
		store.listIssueCards(params.id)
	]);
	return { conversation, fragments, toolCalls, drafts, issueCards };
};
