// Conversations left unfinished by a reload or a closed tab: on startup,
// delete the empty ones and mark the rest as dropped, with `summaryPending` so
// the stop hook runs for them afterwards (#33, `catch-up.ts`). Conversations
// still live in another tab (`isLive`) are left alone.
import { conversationDelta } from '#lib/usage-totals.ts';
import { hasUserInput, inputTitle } from '#lib/tools/user-input.ts';
import { titleFrom } from './transcript';
import type { Store, UsageDelta } from '#lib/store/index.ts';

/** Adds usage to the global totals; false when the write failed (the caller leaves the conversation for later). */
async function count(store: Store, delta: UsageDelta, now: number, id: string): Promise<boolean> {
	try {
		await store.addUsageTotals(delta, now, id);
		return true;
	} catch {
		return false;
	}
}

export async function repairUnfinished(
	store: Store,
	now: number,
	isLive: (id: string) => boolean = () => false
): Promise<number> {
	let repaired = 0;
	for (const c of await store.listConversations()) {
		if (c.endedAt !== undefined || isLive(c.id)) continue;
		const fragments = await store.listFragments(c.id);
		const calls = await store.listToolCalls(c.id);
		// Something typed or pasted is content too, even when nothing was said (#117).
		if (fragments.length === 0 && !hasUserInput(calls)) {
			// Seconds a silent session was billed still count, as when it ends normally (#124).
			// Counted first, marking the record; if the count fails the record stays for the next
			// startup, and a delete that fails after it can't count them twice.
			const billed = conversationDelta(c, true);
			if (billed && !(await count(store, billed, now, c.id))) continue;
			await store.deleteConversation(c.id);
		} else {
			// Only typed input and no speech: end at the last tool call (typed input or a call it led to).
			const last =
				fragments.length > 0
					? fragments.reduce((m, f) => Math.max(m, f.endMs), 0)
					: calls.reduce((m, call) => Math.max(m, call.endMs ?? call.startMs), 0);
			// Calls in flight at the reload will never report back.
			for (const call of calls) {
				if (call.status !== 'running') continue;
				await store.saveToolCall({
					...call,
					status: 'error',
					error: 'The page was closed before the call finished.',
					endMs: Math.max(call.startMs, last)
				});
			}
			const patch = {
				endedAt: Math.min(now, c.startedAt + last),
				endReason: 'dropped',
				error: 'The page was closed or reloaded during the conversation.',
				title: c.title ?? titleFrom(fragments) ?? inputTitle(calls),
				summaryPending: true
			};
			// Its usage was saved as it arrived; count it once (#124) before it counts as ended,
			// since a later repair skips ended conversations. If the count fails, retry next startup.
			const delta = conversationDelta({ ...c, ...patch });
			if (delta && !(await count(store, delta, now, c.id))) continue;
			await store.updateConversation(c.id, patch);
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
