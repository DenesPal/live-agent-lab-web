import { error } from '@sveltejs/kit';
import { getStore } from '#lib/store/index.ts';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ params }) => {
	const store = getStore();
	const conversation = await store.getConversation(params.id);
	if (!conversation) error(404, 'Conversation not found');
	return { conversation, fragments: await store.listFragments(params.id) };
};
