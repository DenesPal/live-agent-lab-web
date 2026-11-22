// The sidebar's conversation list.
import { liveConversationIds } from '#lib/conversation/locks.ts';
import { adoptOrphans, repairUnfinished } from '#lib/conversation/repair.ts';
import { getStore, type Conversation } from '#lib/store/index.ts';

class ConversationsState {
	list = $state.raw<Conversation[]>([]);
	loaded = $state(false);

	/** First load: tidy up conversations a reload left unfinished, then list. Never throws. */
	async init(): Promise<void> {
		try {
			const live = await liveConversationIds();
			await repairUnfinished(getStore(), Date.now(), (id) => live.has(id));
			await adoptOrphans(getStore());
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
