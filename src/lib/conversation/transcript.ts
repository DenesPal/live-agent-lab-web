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

/** One speaker's words between the other speaker's: what the person hears as a single turn. */
export interface Turn {
	/** The `seq` of the turn's first fragment, which never changes as more words arrive. */
	seq: number;
	speaker: Speaker;
	text: string;
	/** When the turn's first fragment started, in milliseconds since the conversation started. */
	startMs: number;
}

/**
 * Joins consecutive fragments of one speaker into turns. A tool call closes the open utterance, so
 * an answer it interrupted is stored as two fragments (see `closeTurns`), but it is one answer.
 */
export function groupTurns(fragments: readonly TranscriptFragment[]): Turn[] {
	const turns: Turn[] = [];
	for (const fragment of fragments) {
		const last = turns.at(-1);
		if (last && last.speaker === fragment.speaker) {
			const text = fragment.text.trim();
			// The pieces may or may not carry the space between them.
			if (text) last.text = last.text.trimEnd() ? `${last.text.trimEnd()} ${text}` : text;
		} else {
			turns.push({
				seq: fragment.seq,
				speaker: fragment.speaker,
				text: fragment.text,
				startMs: fragment.startMs
			});
		}
	}
	return turns;
}

/** First user words, for the sidebar. */
export function titleFrom(fragments: readonly TranscriptFragment[], max = 60): string | undefined {
	const first = fragments.find((f) => f.speaker === 'user' && f.text.trim());
	if (!first) return undefined;
	const text = first.text.trim().replace(/\s+/g, ' ');
	return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}
