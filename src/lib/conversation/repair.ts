// Conversations left unfinished by a reload or a closed tab: on startup,
// delete the empty ones and mark the rest as dropped, with `summaryPending` so
// the stop hook runs for them afterwards (#33, `catch-up.ts`). Conversations
// still live in another tab (`isLive`) are left alone.
import { conversationDelta } from '#lib/usage-totals.ts';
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
			// Seconds a silent session was billed still count, as when it ends normally (#124).
			const billed = conversationDelta(c, true);
			await store.deleteConversation(c.id);
			if (billed) await store.addUsageTotals(billed, now).catch(() => undefined);
		} else {
			const last = fragments.reduce((m, f) => Math.max(m, f.endMs), 0);
			// Calls in flight at the reload will never report back.
			for (const call of await store.listToolCalls(c.id)) {
				if (call.status !== 'running') continue;
				await store.saveToolCall({
					...call,
					status: 'error',
					error: 'The page was closed before the call finished.',
					endMs: Math.max(call.startMs, last)
				});
			}
			const closed = await store.updateConversation(c.id, {
				endedAt: Math.min(now, c.startedAt + last),
				endReason: 'dropped',
				error: 'The page was closed or reloaded during the conversation.',
				title: c.title ?? titleFrom(fragments),
				summaryPending: true
			});
			// Its usage was saved as it arrived; count it now, once (#124). Best effort.
			const delta = closed && conversationDelta(closed);
			if (delta) await store.addUsageTotals(delta, now, c.id).catch(() => undefined);
		}
		repaired++;
	}
	return repaired;
}

/**
 * Conversations whose project no longer exists (e.g. deleted in another tab
 * mid-session) move to the first project, so they stay visible and deletable.
 */
export async function adoptOrphans(store: Store): Promise<number> {
	const projects = await store.listProjects();
	const known = new Set(projects.map((p) => p.id));
	let adopted = 0;
	for (const c of await store.listConversations()) {
		if (known.has(c.projectId)) continue;
		await store.updateConversation(c.id, { projectId: projects[0].id });
		adopted++;
	}
	return adopted;
}
