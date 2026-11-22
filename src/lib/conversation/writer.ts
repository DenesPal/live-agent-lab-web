// Ordered, coalescing writes of fragments: while one write runs, later
// updates of the same utterance replace each other, so a burst of deltas
// becomes a few IndexedDB puts.
import type { Store, TranscriptFragment } from '#lib/store/index.ts';

export interface FragmentWriter {
	write(fragment: TranscriptFragment): void;
	/** Resolves when everything written so far is stored. */
	flush(): Promise<void>;
}

export function createFragmentWriter(
	store: Store,
	onError: (e: unknown) => void = () => {}
): FragmentWriter {
	const pending = new Map<number, TranscriptFragment>();
	let running: Promise<void> | undefined;

	async function drain() {
		while (pending.size > 0) {
			const batch = [...pending.values()].sort((a, b) => a.seq - b.seq);
			pending.clear();
			for (const f of batch) {
				try {
					await store.saveFragment(f);
				} catch (e) {
					onError(e);
				}
			}
		}
	}

	return {
		write(fragment) {
			pending.set(fragment.seq, fragment);
			running ??= drain().finally(() => {
				running = undefined;
			});
		},
		async flush() {
			while (running) await running;
		}
	};
}
