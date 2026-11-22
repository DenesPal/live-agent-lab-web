// The sidebar's conversation list.
import { getStore, type Conversation } from '#lib/store/index.ts';

class ConversationsState {
	list = $state.raw<Conversation[]>([]);
	loaded = $state(false);

	async refresh(): Promise<void> {
		this.list = await getStore().listConversations();
		this.loaded = true;
	}
}

export const conversations = new ConversationsState();
