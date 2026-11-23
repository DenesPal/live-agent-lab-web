// Conversations a reload or a closed tab cut off (#33). Startup repair marks
// them `summaryPending`; afterwards the stop hook runs for each of them, oldest
// first and one at a time, so the next session gets their recap and memory.
// Oldest first (the issue said newest first) so memory rewrites apply in the
// order the conversations happened, and an older decision can't overwrite a
// newer one.
import type { Conversation, Project, Store } from '#lib/store/index.ts';
import { StopHookError, type StopHookResult } from './stop-hook.ts';

export type CatchUpProgress =
	| { status: 'running' }
	| { status: 'done'; result: StopHookResult }
	/** `retry`: the conversation keeps its mark and the queue stopped. */
	| { status: 'error'; message: string; retry: boolean };

export interface CatchUpDeps {
	store: Store;
	/** Runs the stop hook for one conversation. */
	summarise: (conversationId: string, project: Project) => Promise<StopHookResult>;
	/**
	 * Runs `fn` unless another tab is summarising the same conversation; false
	 * when it was skipped. The app passes `withSummaryLock`.
	 */
	exclusive: (conversationId: string, fn: () => Promise<void>) => Promise<boolean>;
	/** Stops the queue (Clear all data, a deleted project). */
	signal?: AbortSignal;
	onProgress?: (conversationId: string, progress: CatchUpProgress) => void;
	/** The queue stopped on a failure that would fail every conversation; the marks stay. */
	onStopped?: () => void;
}

/**
 * Cut off by a reload, with a transcript, and its stop hook hasn't finished.
 * The mark alone decides, not the summary: a summary saved before a failed
 * memory update must not hide the update still owed.
 */
export function needsSummary(c: Conversation): boolean {
	return c.summaryPending === true;
}

/**
 * Runs the stop hook for every conversation that `needsSummary`, oldest first.
 * The mark is cleared after a summary, or an error about the conversation
 * itself (refused, cut short, malformed). It stays when the run was cancelled
 * or failed for a reason that would fail every conversation (network, key,
 * rate limit, outage); the queue then stops, and a later page load tries
 * again. Returns how many ran.
 */
export async function summariseRepaired(deps: CatchUpDeps): Promise<number> {
	const { store, signal } = deps;
	let ran = 0;
	let stopped = false;
	const queue = (await store.listConversations()).filter(needsSummary).reverse();
	for (const listed of queue) {
		if (signal?.aborted || stopped) break;
		await deps.exclusive(listed.id, async () => {
			// Another tab may have summarised it, or it was deleted, meanwhile.
			const c = await store.getConversation(listed.id);
			if (!c || !needsSummary(c) || signal?.aborted) return;
			const project = await store.getProject(c.projectId);
			if (!project) return;
			ran++;
			deps.onProgress?.(c.id, { status: 'running' });
			let progress: CatchUpProgress;
			try {
				progress = { status: 'done', result: await deps.summarise(c.id, project) };
			} catch (e) {
				// Only a StopHookError can say the problem is this conversation's.
				const retry = !(e instanceof StopHookError) || e.retryable;
				progress = { status: 'error', message: e instanceof Error ? e.message : String(e), retry };
			}
			if (signal?.aborted) return;
			if (progress.status !== 'error' || !progress.retry) {
				try {
					await store.updateConversation(c.id, { summaryPending: undefined });
				} catch (e) {
					// Storage failed: the mark stays and this conversation runs again later. Its
					// status line must still end, not stay at "Summarising…" (#67).
					const why = e instanceof Error ? e.message : String(e);
					const message =
						progress.status === 'error'
							? progress.message
							: `The summary was saved, but marking it finished failed: ${why}`;
					progress = { status: 'error', message, retry: true };
				}
			}
			if (progress.status === 'error' && progress.retry) {
				stopped = true;
				deps.onStopped?.();
			}
			deps.onProgress?.(c.id, progress);
		});
	}
	return ran;
}
