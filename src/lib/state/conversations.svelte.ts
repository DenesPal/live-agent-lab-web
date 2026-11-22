// The sidebar's conversation list.
import { repairUnfinished } from '#lib/conversation/repair.ts';
import { getStore, type Conversation } from '#lib/store/index.ts';

class ConversationsState {
	list = $state.raw<Conversation[]>([]);
	loaded = $state(false);

	/** First load: tidy up conversations a reload left unfinished, then list. Never throws. */
	async init(): Promise<void> {
		try {
			await repairUnfinished(getStore(), Date.now());
		} catch {
			// Storage problems are reported by the settings banner.
		}
		await this.refresh();
	}

	async refresh(): Promise<void> {
		try {
			this.list = await getStore().listConversations();
		} catch {
			this.list = [];
		}
		this.loaded = true;
	}
}

export const conversations = new ConversationsState();
