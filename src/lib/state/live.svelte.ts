// The active voice conversation, shared by the layout and the pages.
import {
	ConversationRecorder,
	IDLE,
	type RecorderSnapshot,
	type SendInputResult,
	type UserInput
} from '#lib/conversation/recorder.ts';
import { summariseRepaired, type CatchUpProgress } from '#lib/conversation/catch-up.ts';
import { holdConversationLock, withSummaryLock } from '#lib/conversation/locks.ts';
import { runStopHook, StopHookError, type StopHookDeps } from '#lib/conversation/stop-hook.ts';
import { browserDeps, createSession, devLogger } from '#lib/live/index.ts';
import { apiBaseProblem } from '#lib/settings.ts';
import { IMAGE_BUDGET } from '#lib/images.ts';
import { getStore, type Project, type Settings } from '#lib/store/index.ts';
import { endSessionTool } from '#lib/tools/end-session.ts';
import { draftIssuesTool } from '#lib/tools/draft-issues.ts';
import { showIssueTool } from '#lib/tools/show-issue.ts';
import { whiteboardTools } from '#lib/tools/whiteboard.ts';
import { validateMermaid } from '#lib/whiteboard/mermaid.ts';
import { validateSvg } from '#lib/whiteboard/svg.ts';
import { githubTool } from '#lib/tools/github.ts';
import { hostedTools } from '#lib/tools/hosted.ts';
import { createRegistry } from '#lib/tools/registry.ts';
import { saveMemoryTool } from '#lib/tools/save-memory.ts';
import { conversations } from './conversations.svelte.ts';
import { memory } from './memory.svelte.ts';

const logger = devLogger('[conversation]');

function newId(): string {
	return typeof crypto !== 'undefined' && 'randomUUID' in crypto
		? crypto.randomUUID()
		: `c_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

/** The stop hook's progress, shown in the pane after a conversation. */
export type HookState =
	| { status: 'idle' }
	| { status: 'running' }
	| { status: 'done'; summarySaved: boolean; memoryUpdated: boolean }
	| { status: 'error'; message: string };

/** The startup summary running now. */
interface CatchUpItem {
	id: string;
	projectId: string;
	abort: AbortController;
	done: Promise<void>;
}

/** How long Start waits for the previous conversation's stop hook. */
const HOOK_WAIT_MS = 20_000;

function hookDeps(settings: Settings, signal: AbortSignal): StopHookDeps {
	return {
		signal,
		store: getStore(),
		fetch: (...args) => fetch(...args),
		apiBase: settings.apiBase,
		apiKey: settings.openaiKey,
		model: settings.summaryModel,
		updateMemory: (scope, update) => memory.update(scope, update)
	};
}

/** The settings the stop hook depends on changed. */
function hookSettingsChanged(a: Settings, b: Settings): boolean {
	return (
		a.openaiKey !== b.openaiKey || a.apiBase !== b.apiBase || a.summaryModel !== b.summaryModel
	);
}

function hookState(p: CatchUpProgress): HookState {
	if (p.status === 'running') return p;
	if (p.status === 'error') {
		const later = p.retry
			? ' It will be tried again the next time the app opens or Settings are saved.'
			: '';
		const message = /[.!?…]$/.test(p.message) ? p.message : `${p.message}.`;
		return { status: 'error', message: `${message}${later}` };
	}
	return {
		status: 'done',
		summarySaved: p.result.summary !== '',
		memoryUpdated: p.result.projectMemoryChanged || p.result.globalMemoryChanged
	};
}

class LiveConversationState {
	snapshot = $state.raw<RecorderSnapshot>(IDLE);
	/** A session is connecting, live or closing. */
	active = $derived(['connecting', 'live', 'closing'].includes(this.snapshot.status));
	/** Project of the current (or last) conversation. */
	projectId = $state<string | undefined>();
	hook = $state.raw<HookState>({ status: 'idle' });
	/** Stop hooks run at startup for conversations a reload cut off, by conversation id. */
	repaired = $state.raw<Record<string, HookState>>({});
	/** Start is waiting for this project's startup summary to finish. */
	waitingForSummary = $state(false);
	private recorder: ConversationRecorder | undefined;
	/** The stop hook still running, if any, and how to cancel it. */
	private pendingHook: { done: Promise<void>; abort: AbortController } | undefined;
	private catchUpStarted = false;
	/** Settings saved while the startup summaries ran; used if the run stops on a failure. */
	private catchUpRestart: Settings | undefined;
	/** The Start waiting for a stop hook; Clear all data or deleting its project cancels it. */
	private pendingStart = $state.raw<{ projectId: string } | undefined>();
	/** Start is waiting for a stop hook or a startup summary, before the session opens. */
	get starting(): boolean {
		return this.pendingStart !== undefined;
	}
	/** The startup summaries of cut-off conversations, and how to cancel them all. */
	private catchUp: { abort: AbortController; item?: CatchUpItem } | undefined;

	async start(settings: Settings, project: Project): Promise<void> {
		if (this.active) return;
		const pending = { projectId: project.id };
		this.pendingStart = pending;
		// The next conversation should start with the last one's summary and memory.
		const item = this.catchUp?.item;
		const hooks = [
			this.pendingHook?.done,
			item?.projectId === project.id ? item.done : undefined
		].filter((p) => p !== undefined);
		if (hooks.length > 0) {
			let timer: ReturnType<typeof setTimeout> | undefined;
			// The pane already shows a running stop hook; say why Start waits otherwise.
			this.waitingForSummary = item?.projectId === project.id;
			try {
				await Promise.race([
					Promise.all(hooks),
					new Promise((r) => (timer = setTimeout(r, HOOK_WAIT_MS)))
				]);
			} finally {
				clearTimeout(timer);
				this.waitingForSummary = false;
			}
		}
		// Cleared or its project deleted meanwhile, or a newer Start took over.
		if (this.pendingStart !== pending) return;
		this.pendingStart = undefined;
		if (this.active) return;
		this.projectId = project.id;
		this.hook = { status: 'idle' };
		const recorder = new ConversationRecorder(
			{
				store: getStore(),
				createSession: (options) => createSession(options, browserDeps()),
				now: () => Date.now(),
				newId,
				lock: holdConversationLock,
				// Through the shared memory state, so an open memory view updates at once.
				tools: (p, effective, context) => {
					const { drafts, issues: issueBook } = context;
					const github = githubTool(effective.githubToken, p.repos);
					return createRegistry(
						[
							saveMemoryTool({
								projectId: p.id,
								append: (scope, text) => memory.append(scope, text)
							}),
							// Cards are useful even before a token is set: the user can copy them.
							...(p.repos.length > 0
								? [
										draftIssuesTool({
											repos: p.repos,
											canCreate: github !== undefined,
											add: (repo, issues) => drafts.add(repo, issues)
										})
									]
								: []),
							// Showing a read issue needs the GitHub tool to have read it.
							...(github !== undefined
								? [showIssueTool({ repos: p.repos, show: (repo, n) => issueBook.show(repo, n) })]
								: []),
							// Offered unless the global or the project setting turns it off (#136).
							...whiteboardTools(effective, { validateMermaid, validateSvg }),
							// Always offered: leaving by voice doesn't depend on any setting (#115).
							endSessionTool({ end: () => context.endSession() })
						],
						hostedTools(effective, github)
					);
				},
				warn: (m) => logger.warn(m),
				debug: (m) => logger.debug(m)
			},
			(s) => {
				if (this.recorder !== recorder) return;
				const wasActive = this.active;
				this.snapshot = s;
				// Ended by Stop, a dropped connection or an error: show the saved state.
				if (wasActive && !this.active) {
					void conversations.refresh();
					// Kept (something was said or typed): summarise it and update memory.
					if (s.conversation?.endedAt !== undefined) {
						void this.summarise(recorder, s.conversation.id, settings, project);
					}
				}
			}
		);
		this.recorder = recorder;
		this.snapshot = recorder.snapshot();
		try {
			await recorder.start(settings, project);
		} finally {
			await conversations.refresh();
		}
	}

	/** The stop hook: summary on the conversation, memory updated automatically. Never throws. */
	private async summarise(
		recorder: ConversationRecorder,
		conversationId: string,
		settings: Settings,
		project: Project
	): Promise<void> {
		const mine = () => this.recorder === recorder;
		this.hook = { status: 'running' };
		const abort = new AbortController();
		let finish!: () => void;
		const pending = { done: new Promise<void>((r) => (finish = r)), abort };
		this.pendingHook = pending;
		try {
			const result = await runStopHook(hookDeps(settings, abort.signal), conversationId, project);
			if (mine()) {
				this.hook = {
					status: 'done',
					summarySaved: result.summary !== '',
					memoryUpdated: result.projectMemoryChanged || result.globalMemoryChanged
				};
			}
		} catch (e) {
			const message = e instanceof Error ? e.message : String(e);
			logger.warn(`stop hook failed: ${message}`);
			if (mine() && !abort.signal.aborted) this.hook = { status: 'error', message };
		} finally {
			if (this.pendingHook === pending) this.pendingHook = undefined;
			finish();
			await conversations.refresh();
		}
	}

	/**
	 * After startup repair: runs the stop hook for the conversations a reload
	 * cut off, oldest first (#33). Needs a key and a usable API base; without
	 * them it does nothing, and runs when called again after Settings are saved.
	 * Runs once per page load, or again after it stopped on a key, network or
	 * service failure (so saving a fixed key retries). Never throws.
	 */
	async summariseRepaired(settings: Settings): Promise<void> {
		if (this.catchUpStarted) {
			// Running: a key fixed meanwhile is tried if this run stops on a failure.
			if (this.catchUp) this.catchUpRestart = { ...settings };
			return;
		}
		if (!settings.openaiKey.trim() || !settings.summaryModel.trim()) return;
		if (apiBaseProblem(settings.apiBase)) return;
		// Offline every attempt would fail; the marks wait for the next page load.
		if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
		this.catchUpStarted = true;
		this.catchUpRestart = undefined;
		let stopped = false;
		const snapshot = { ...settings };
		const abort = new AbortController();
		const catchUp: { abort: AbortController; item?: CatchUpItem } = { abort };
		this.catchUp = catchUp;
		try {
			await summariseRepaired({
				store: getStore(),
				signal: abort.signal,
				exclusive: withSummaryLock,
				summarise: async (id, project) => {
					const itemAbort = new AbortController();
					const onAbort = () => itemAbort.abort();
					abort.signal.addEventListener('abort', onAbort, { once: true });
					const run = runStopHook(hookDeps(snapshot, itemAbort.signal), id, project);
					catchUp.item = {
						id,
						projectId: project.id,
						abort: itemAbort,
						done: run.then(
							() => {},
							() => {}
						)
					};
					try {
						return await run;
					} catch (e) {
						// Its project was deleted: not a failure that should stop the queue.
						if (itemAbort.signal.aborted && !abort.signal.aborted) {
							throw new StopHookError('The conversation was deleted; nothing was saved.');
						}
						throw e;
					} finally {
						abort.signal.removeEventListener('abort', onAbort);
					}
				},
				// A fixed key saved in Settings may try again in this page load.
				onStopped: () => (stopped = true),
				onProgress: (id, progress) => {
					const item = catchUp.item;
					if (abort.signal.aborted || (item?.id === id && item.abort.signal.aborted)) return;
					if (progress.status === 'error') {
						logger.warn(`stop hook failed for a cut-off conversation: ${progress.message}`);
					}
					this.repaired = { ...this.repaired, [id]: hookState(progress) };
					if (progress.status !== 'running') void conversations.refresh();
				}
			});
		} catch (e) {
			// Storage failed (listing, locking, reading): the marks stay.
			stopped = true;
			logger.warn(`summaries after a reload failed: ${e instanceof Error ? e.message : String(e)}`);
		} finally {
			if (this.catchUp === catchUp) {
				this.catchUp = undefined;
				if (stopped && !abort.signal.aborted) {
					this.catchUpStarted = false;
					// Settings saved while it ran: try them now, unless nothing that matters changed.
					const next = this.catchUpRestart;
					this.catchUpRestart = undefined;
					if (next && hookSettingsChanged(snapshot, next)) void this.summariseRepaired(next);
				}
			}
			await conversations.refresh();
		}
	}

	/**
	 * Before Clear all data (no argument) or deleting a project: the stop hook
	 * must not write anything back. For a project, the startup summaries only
	 * stop for that project's conversation; the others carry on.
	 */
	cancelSummary(projectId?: string): void {
		if (projectId === undefined || this.pendingStart?.projectId === projectId) {
			this.pendingStart = undefined;
		}
		this.pendingHook?.abort.abort();
		this.pendingHook = undefined;
		if (this.hook.status === 'running') this.hook = { status: 'idle' };
		if (projectId === undefined) {
			this.catchUp?.abort.abort();
			this.catchUp = undefined;
			this.catchUpRestart = undefined;
			this.repaired = {};
		} else if (this.catchUp?.item?.projectId === projectId) {
			this.catchUp.item.abort.abort();
		}
	}

	/** Called on `pagehide`: closes the session best effort; startup repair handles the rest. */
	abandon(): void {
		if (this.active) this.recorder?.abandon();
	}

	/** Mute or unmute the microphone of the running conversation. */
	toggleMute(): void {
		this.recorder?.setMuted(!this.snapshot.muted);
	}

	/** Sends typed text and pasted images to the model of the running conversation (#117). */
	sendInput(input: UserInput): SendInputResult {
		return (
			this.recorder?.sendUserInput(input) ?? { ok: false, error: 'There is no live conversation.' }
		);
	}

	/** The data URL budget for one pasted image on the running conversation's connection. */
	imageBudget(): number {
		return this.recorder?.imageBudget() ?? IMAGE_BUDGET;
	}

	async stop(): Promise<void> {
		await this.recorder?.stop();
	}

	/**
	 * The sidebar deleted a conversation: if the pane still shows it (it has
	 * stopped), stop its summary and clear the pane instead of leaving a view
	 * of a conversation that is gone. Any other conversation is left alone.
	 */
	forget(conversationId: string): void {
		if (this.active || this.snapshot.conversation?.id !== conversationId) return;
		this.pendingHook?.abort.abort();
		this.pendingHook = undefined;
		this.reset();
	}

	/** Clears the pane for a new conversation (only when nothing is running). */
	reset(): void {
		if (this.active) return;
		this.recorder = undefined;
		this.snapshot = IDLE;
		this.projectId = undefined;
		this.hook = { status: 'idle' };
	}
}

export const live = new LiveConversationState();

if (typeof window !== 'undefined') {
	window.addEventListener('pagehide', () => live.abandon());
}
