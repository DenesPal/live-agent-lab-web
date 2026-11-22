// Marks a conversation as live in this tab, so startup repair in another tab
// leaves it alone. Uses the Web Locks API; without it, locks are no-ops.
const PREFIX = 'svelte-gpt-live:conversation:';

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
