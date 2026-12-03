// The transcript the app keeps for client delegation (#138). GPT-Live's delegation event carries
// no request text, only a time offset (docs/gpt-live-protocol.md §11), so the app collects both
// speakers' transcript deltas with their timestamps and builds the backend's view of the
// conversation from them: one timeline, labelled, with a marker where the user cut in.
import type { Speaker } from '#lib/store/index.ts';
import {
	ASSISTANT_LABEL,
	INTERRUPTED_MARKER,
	REQUEST_MARKER,
	USER_LABEL,
	WINDOW_CUT,
	WINDOW_INTRO
} from '#lib/prompts/client-delegation.ts';

export interface TimedDelta {
	/** Arrival number, never reused: what a window already sent is told apart by this, not by time. */
	seq: number;
	speaker: Speaker;
	text: string;
	/** On the session's timeline, in milliseconds. */
	startMs: number;
	endMs: number;
}

/** Deltas kept; a long conversation drops its oldest. Far more than any window can use. */
export const MAX_DELTAS = 4000;
/** Most turns in one window. */
export const WINDOW_TURNS = 16;
/** Most characters of transcript in one window (the newest are kept). */
export const WINDOW_CHARS = 6000;

export interface WindowOptions {
	/**
	 * Only deltas that arrived after this one (the newest the backend already got). By arrival, not
	 * time: a delta whose transcript trails can start earlier than words already sent.
	 */
	afterSeq?: number;
	/** Where the voice model handed the request over: marked where speech after it begins. */
	requestAtMs?: number;
	maxTurns?: number;
	maxChars?: number;
}

export interface TranscriptWindow {
	/** The backend's user message, or undefined when there is no new speech. */
	text: string | undefined;
	/** Arrival number of the newest delta the window covers, even when the bound left some out. */
	throughSeq: number;
}

type Turn =
	{ kind: 'speech'; speaker: Speaker; text: string; interrupted: boolean } | { kind: 'marker' };

const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();

export class TimedTranscript {
	private deltas: TimedDelta[] = [];
	private nextOrder = 0;
	/** Deltas ever added, so a caller can tell whether more arrived. */
	count = 0;

	/** Without timestamps a delta follows the one before it, so arrival order stands in for time. */
	add(speaker: Speaker, text: string, startMs?: number, endMs?: number): void {
		const start = startMs ?? this.nextOrder;
		const end = Math.max(start, endMs ?? start);
		// Strictly increasing, so deltas without timestamps still sort in arrival order.
		this.nextOrder = Math.max(this.nextOrder, end) + 1;
		this.deltas.push({ seq: this.count++, speaker, text, startMs: start, endMs: end });
		if (this.deltas.length > MAX_DELTAS) this.deltas.splice(0, this.deltas.length - MAX_DELTAS);
	}

	/** End of the newest delta of one speaker, or undefined when it has none. */
	lastEnd(speaker: Speaker): number | undefined {
		let end: number | undefined;
		for (const d of this.deltas) if (d.speaker === speaker) end = Math.max(end ?? 0, d.endMs);
		return end;
	}

	window(options: WindowOptions = {}): TranscriptWindow {
		const after = options.afterSeq ?? -1;
		// By start time, arrival order for ties: the two speakers' deltas arrive on separate events.
		const fresh = this.deltas
			.filter((d) => d.seq > after)
			.sort((a, b) => a.startMs - b.startMs || a.seq - b.seq);
		if (fresh.length === 0) return { text: undefined, throughSeq: after };
		const throughSeq = Math.max(...fresh.map((d) => d.seq));

		const turns: Turn[] = [];
		let voiceEnd = -Infinity;
		let marked = options.requestAtMs === undefined;
		for (const d of fresh) {
			if (!marked && d.startMs > (options.requestAtMs ?? 0)) {
				// Only when speech follows the request, so a marker never ends the window.
				turns.push({ kind: 'marker' });
				marked = true;
			}
			const last = turns.at(-1);
			if (last?.kind === 'speech' && last.speaker === d.speaker) {
				last.text += d.text;
			} else {
				// The user starting while the voice was still going (its delta's end lies ahead).
				const interrupted = d.speaker === 'user' && last?.kind === 'speech' && d.startMs < voiceEnd;
				turns.push({ kind: 'speech', speaker: d.speaker, text: d.text, interrupted });
			}
			if (d.speaker === 'assistant') voiceEnd = Math.max(voiceEnd, d.endMs);
		}
		return { text: render(turns, options), throughSeq };
	}
}

function render(turns: Turn[], options: WindowOptions): string | undefined {
	const maxTurns = options.maxTurns ?? WINDOW_TURNS;
	const maxChars = options.maxChars ?? WINDOW_CHARS;
	const lines = turns.flatMap((turn, i): string[] => {
		if (turn.kind === 'marker') return [REQUEST_MARKER];
		const text = tidy(turn.text);
		if (!text) return [];
		const label = turn.speaker === 'user' ? USER_LABEL : ASSISTANT_LABEL;
		const next = turns[i + 1];
		// The voice was cut off by the user's turn right after this one.
		const cutOff = next?.kind === 'speech' && next.interrupted && turn.speaker === 'assistant';
		return [`${label}: ${text}${cutOff ? ` ${INTERRUPTED_MARKER}` : ''}`];
	});
	if (lines.length === 0) return undefined;
	// Bounded: the newest lines win; the first one kept is clipped when it alone is too long.
	let kept = lines.slice(-maxTurns);
	let total = 0;
	const fit: string[] = [];
	for (const line of [...kept].reverse()) {
		const room = maxChars - total;
		if (room <= 0) break;
		fit.unshift(line.length <= room ? line : `…${line.slice(line.length - room + 1)}`);
		total += line.length + 1;
	}
	kept = fit;
	const dropped = kept.length < lines.length;
	return [
		WINDOW_INTRO,
		'<voice_transcript>',
		...(dropped ? [WINDOW_CUT] : []),
		...kept.map((l) => l.replace(/<\/(\s*voice_transcript\s*>)/gi, '<\\/$1')),
		'</voice_transcript>'
	].join('\n');
}
