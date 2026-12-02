// Marks a conversation as live in this tab, so startup repair in another tab
// leaves it alone. Uses the Web Locks API; without it, locks are no-ops.
const PREFIX = 'live-agent-lab-web:conversation:';

function locks(): LockManager | undefined {
	return typeof navigator !== 'undefined' && 'locks' in navigator ? navigator.locks : undefined;
}

/** Holds the conversation's lock until the returned function is called. */
export async function holdConversationLock(id: string): Promise<() => void> {
	const manager = locks();
	if (!manager) return () => {};
	let release!: () => void;
	const released = new Promise<void>((resolve) => (release = resolve));
	await new Promise<void>((granted) => {
		void manager.request(PREFIX + id, () => {
			granted();
			return released;
		});
	});
	return release;
}

/** Ids of conversations that a tab currently holds as live. */
export async function liveConversationIds(): Promise<Set<string>> {
	const manager = locks();
	if (!manager) return new Set();
	const { held = [] } = await manager.query();
	return new Set(
		held.flatMap((l) => (l.name?.startsWith(PREFIX) ? [l.name.slice(PREFIX.length)] : []))
	);
}

const SUMMARY_PREFIX = 'live-agent-lab-web:summary:';

/**
 * Runs `fn` while holding the conversation's summary lock, unless another tab
 * holds it already (then `fn` doesn't run and the result is false). Without
 * the Web Locks API `fn` always runs.
 */
export async function withSummaryLock(id: string, fn: () => Promise<void>): Promise<boolean> {
	const manager = locks();
	if (!manager) {
		await fn();
		return true;
	}
	return manager.request(SUMMARY_PREFIX + id, { ifAvailable: true }, async (lock) => {
		if (!lock) return false;
		await fn();
		return true;
	});
}
