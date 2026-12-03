// A delegation's timeline (#157): when each step of one delegated turn happened, relative to the
// moment the voice model handed the work over. Worked out from the stored tool calls alone (the
// delegation mark, the tool calls and the reasoning replies), so a live conversation and a past one
// show the same, in both delegation modes.
import type { ToolCall } from '#lib/store/index.ts';
import { DELEGATION_NAME, readMark, type DelegationMark } from '#lib/tools/delegation-mark.ts';
import { REASONING_REPLY_NAME } from '#lib/tools/reasoning-reply.ts';
import { USER_INPUT_NAME } from '#lib/tools/user-input.ts';
import { WEB_SOURCES_NAME } from '#lib/tools/web-search.ts';

export interface TimelineStep {
	key: string;
	label: string;
	/** Milliseconds after the delegation started; negative for what came before it. */
	atMs: number;
	/** How long the step took, for one that ends later (a tool call). */
	tookMs?: number;
	failed?: boolean;
}

export interface DelegationTimeline {
	/** Milliseconds since the conversation started: the delegation's start, as the clock shows it. */
	startMs: number;
	steps: TimelineStep[];
	/** When the final reasoning reply arrived, after the start. */
	replyMs?: number;
	/** When the voice began the answer after it (or its first words, when the reply was never seen). */
	voiceMs?: number;
}

/** Not work: a delegation's mark, and what the user typed. */
const isBoundary = (c: ToolCall) => c.name === DELEGATION_NAME || c.name === USER_INPUT_NAME;
/** Calls that are not steps of their own: the line of web sources is part of the answer. */
const isStep = (c: ToolCall) => !isBoundary(c) && c.name !== WEB_SOURCES_NAME;

const plain = (label: string) => label.replace(/…$/, '');

/** Ties at one time read in the order things happen. */
const ORDER = { speech: 0, handed: 1, voice: 2, work: 3, reply: 4, answer: 5 } as const;

function build(mark: DelegationMark, work: ToolCall[]): DelegationTimeline {
	const replies = work.filter((c) => c.name === REASONING_REPLY_NAME);
	const calls = work.filter((c) => c.name !== REASONING_REPLY_NAME);
	const rel = (ms: number) => ms - mark.startMs;
	// An answer stamped before the newest reply belongs to an earlier reply: it isn't this one's.
	const lastReply = replies.at(-1);
	const answerMs =
		mark.answerMs !== undefined && lastReply && mark.answerMs >= lastReply.startMs
			? mark.answerMs
			: undefined;
	const steps: { rank: number; step: TimelineStep }[] = [];
	const add = (rank: number, step: TimelineStep) => steps.push({ rank, step });
	if (mark.speechEndMs !== undefined) {
		// The newest words that had arrived: transcription can trail the speech itself.
		add(ORDER.speech, {
			key: 'speech',
			label: 'Your last words arrived',
			atMs: rel(mark.speechEndMs)
		});
	}
	add(ORDER.handed, { key: 'handed', label: 'Handed to the reasoning model', atMs: 0 });
	// The first words may already be the answer: one step, not two at the same moment.
	if (mark.voiceMs !== undefined && !(answerMs !== undefined && answerMs === mark.voiceMs)) {
		add(ORDER.voice, { key: 'voice', label: 'Voice began speaking', atMs: rel(mark.voiceMs) });
	}
	for (const c of calls) {
		const failed = c.status === 'error';
		add(ORDER.work, {
			key: c.callId,
			label: failed ? `${plain(c.label)} (failed)` : plain(c.label),
			atMs: rel(c.startMs),
			...(c.endMs !== undefined && c.endMs > c.startMs && { tookMs: c.endMs - c.startMs }),
			...(failed && { failed })
		});
	}
	for (const r of replies) {
		add(ORDER.reply, {
			key: r.callId,
			label: 'Reasoning model replied',
			atMs: rel(r.startMs)
		});
	}
	if (answerMs !== undefined) {
		add(ORDER.answer, {
			key: 'answer',
			label: 'Voice began the answer',
			atMs: rel(answerMs)
		});
	}
	steps.sort((a, b) => a.step.atMs - b.step.atMs || a.rank - b.rank);
	return {
		startMs: mark.startMs,
		steps: steps.map((s) => s.step),
		...(lastReply && { replyMs: rel(lastReply.startMs) }),
		// Without a reply the voice's first words are all there is; with one, nothing is known of
		// the speech after it until the voice speaks again.
		...(answerMs !== undefined
			? { voiceMs: rel(answerMs) }
			: !lastReply && mark.voiceMs !== undefined && { voiceMs: rel(mark.voiceMs) })
	};
}

/**
 * The timeline of every delegation in the conversation, by the call it is shown under: its final
 * reasoning reply, else its last call. Work belongs to the delegation it names (`delegationId`),
 * so a delegation that overlaps another, or a message typed while it worked, doesn't take its
 * calls. A delegation with no work yet has none.
 */
export function delegationTimelines(calls: readonly ToolCall[]): Map<string, DelegationTimeline> {
	// Start order, ties by id: what the store lists.
	const sorted = [...calls].sort(
		(a, b) => a.startMs - b.startMs || (a.callId < b.callId ? -1 : a.callId > b.callId ? 1 : 0)
	);
	const result = new Map<string, DelegationTimeline>();
	for (const call of sorted) {
		const mark = readMark(call);
		if (!mark) continue;
		const work = sorted.filter(
			(c) =>
				c.delegationId === mark.id &&
				(isStep(c) || c.name === REASONING_REPLY_NAME) &&
				c.startMs >= call.startMs
		);
		if (work.length === 0) continue;
		const replies = work.filter((c) => c.name === REASONING_REPLY_NAME);
		const anchor = replies.at(-1) ?? work.at(-1)!;
		result.set(anchor.callId, build(mark, work));
	}
	return result;
}
