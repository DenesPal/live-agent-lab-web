// Conversations left unfinished by a reload or a closed tab: on startup,
// delete the empty ones and mark the rest as dropped. Conversations still live
// in another tab (`isLive`) are left alone.
import { titleFrom } from './transcript';
import type { Store } from '#lib/store/index.ts';

export async function repairUnfinished(
	store: Store,
	now: number,
	isLive: (id: string) => boolean = () => false
): Promise<number> {
	let repaired = 0;
	for (const c of await store.listConversations()) {
		if (c.endedAt !== undefined || isLive(c.id)) continue;
		const fragments = await store.listFragments(c.id);
		if (fragments.length === 0) {
			await store.deleteConversation(c.id);
		} else {
			const last = fragments.reduce((m, f) => Math.max(m, f.endMs), 0);
			await store.updateConversation(c.id, {
				endedAt: Math.min(now, c.startedAt + last),
				endReason: 'dropped',
				error: 'The page was closed or reloaded during the conversation.',
				title: c.title ?? titleFrom(fragments)
			});
		}
		repaired++;
	}
	return repaired;
}
