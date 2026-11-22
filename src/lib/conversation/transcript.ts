// Turns streamed transcript deltas into utterances (TranscriptFragments).
// Rule from the spike: deltas extend the speaker's open utterance; a new
// utterance from one speaker closes the other speaker's.
import type { Speaker, TranscriptFragment } from '#lib/store/index.ts';

export class TranscriptBuilder {
	private items: TranscriptFragment[] = [];
	private open: Partial<Record<Speaker, number>> = {};

	constructor(
		private readonly conversationId: string,
		private readonly startedAt: number
	) {}

	/** Immutable view: changed fragments are replaced by new objects. */
	get fragments(): readonly TranscriptFragment[] {
		return this.items;
	}

	/** Applies one delta; returns the created or updated fragment. */
	applyDelta(speaker: Speaker, text: string, now: number): TranscriptFragment {
		const at = Math.max(0, now - this.startedAt);
		const index = this.open[speaker];
		if (index !== undefined) {
			const prev = this.items[index];
			const next = { ...prev, text: prev.text + text, endMs: at };
			this.items[index] = next;
			return next;
		}
		const fragment: TranscriptFragment = {
			conversationId: this.conversationId,
			seq: this.items.length,
			speaker,
			startMs: at,
			endMs: at,
			text
		};
		this.items.push(fragment);
		this.open = { [speaker]: fragment.seq };
		return fragment;
	}

	/** Closes both speakers' utterances (e.g. before a tool activity line). */
	closeTurns(): void {
		this.open = {};
	}
}

/** First user words, for the sidebar. */
export function titleFrom(fragments: readonly TranscriptFragment[], max = 60): string | undefined {
	const first = fragments.find((f) => f.speaker === 'user' && f.text.trim());
	if (!first) return undefined;
	const text = first.text.trim().replace(/\s+/g, ' ');
	return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}
