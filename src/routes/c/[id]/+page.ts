import { error, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { live } from '#lib/state/live.svelte.ts';
import { getStore } from '#lib/store/index.ts';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ params }) => {
	// The running conversation lives in the conversation pane, not the read-only view.
	if (live.active && live.snapshot.conversation?.id === params.id) redirect(307, resolve('/'));
	const store = getStore();
	const conversation = await store.getConversation(params.id);
	if (!conversation) error(404, 'Conversation not found');
	const [fragments, toolCalls, drafts] = await Promise.all([
		store.listFragments(params.id),
		store.listToolCalls(params.id),
		store.listDrafts(params.id)
	]);
	return { conversation, fragments, toolCalls, drafts };
};
