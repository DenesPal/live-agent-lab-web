// Conversations a reload or a closed tab cut off (#33). Startup repair marks
// them `summaryPending`; afterwards the stop hook runs for each of them, newest
// first and one at a time, so the next session gets their recap and memory.
import type { Conversation, Project, Store } from '#lib/store/index.ts';
import type { StopHookResult } from './stop-hook.ts';

export type CatchUpProgress =
	| { status: 'running' }
	| { status: 'done'; result: StopHookResult }
	| { status: 'error'; message: string };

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
}

/** Cut off by a reload, with a transcript, and never summarised. */
export function needsSummary(c: Conversation): boolean {
	return c.summaryPending === true && !c.summary?.trim();
}

/**
 * Runs the stop hook for every conversation that `needsSummary`, newest first.
 * Each one is tried once: the mark is cleared after a summary or an error, and
 * kept only when the run was cancelled, so it is tried again on a later start.
 * Returns how many ran.
 */
export async function summariseRepaired(deps: CatchUpDeps): Promise<number> {
	const { store, signal } = deps;
	let ran = 0;
	for (const listed of (await store.listConversations()).filter(needsSummary)) {
		if (signal?.aborted) break;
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
				progress = { status: 'error', message: e instanceof Error ? e.message : String(e) };
			}
			if (signal?.aborted) return;
			await store.updateConversation(c.id, { summaryPending: undefined });
			deps.onProgress?.(c.id, progress);
		});
	}
	return ran;
}
