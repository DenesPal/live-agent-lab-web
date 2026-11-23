// The sidebar's conversation list.
import { liveConversationIds } from '#lib/conversation/locks.ts';
import { adoptOrphans, repairUnfinished } from '#lib/conversation/repair.ts';
import { getStore, StoreError, type Conversation } from '#lib/store/index.ts';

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

	/**
	 * Deletes one conversation with its transcript, tool calls, drafts and issue
	 * cards, and drops it from the list. Refuses while it is running in any
	 * tab (its lock is held until the session has ended and been saved).
	 */
	async remove(id: string): Promise<void> {
		if ((await liveConversationIds()).has(id)) {
			throw new StoreError('This conversation is running. Stop it first.');
		}
		await getStore().deleteConversation(id);
		await this.refresh();
	}
}

export const conversations = new ConversationsState();
