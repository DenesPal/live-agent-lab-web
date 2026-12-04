// The moment the voice model handed work over (#157), kept as a tool call so the work panel can
// work out each delegation's timeline in order and a reload keeps it, without a new store entity
// (as `reasoning.reply` and `user.input` do). It is a mark, not work: the panel and the stop
// hook leave it out.
import type { JsonObject } from '#lib/live/index.ts';
import type { JsonValue, ToolCall } from '#lib/store/index.ts';

/** The name stored on the tool call that marks a delegation. */
export const DELEGATION_NAME = 'session.delegation';

/**
 * What the mark knows, all in milliseconds since the conversation started (the clock of every
 * other stored time), except `offsetMs`, which is on the voice session's own timeline.
 */
export interface DelegationMark {
	/** The `delegation.id` of `session.delegation.created`. */
	id: string;
	/** When the event arrived: the start of the delegation. */
	startMs: number;
	target?: string;
	/** `offset_ms` as the server sent it (session timeline), kept for comparing with the clock. */
	offsetMs?: number;
	/** The newest words of the user that had arrived when the delegation started. */
	speechEndMs?: number;
	/** The first words of the voice after the delegation started. */
	voiceMs?: number;
	/** The first words of the voice after the final reasoning reply. */
	answerMs?: number;
}

const isObject = (v: JsonValue | undefined): v is JsonObject =>
	typeof v === 'object' && v !== null && !Array.isArray(v);
const ms = (v: JsonValue | undefined): number | undefined =>
	typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined;

/** The args to store for a mark: only the fields that are known. */
export function markArgs(mark: Omit<DelegationMark, 'startMs'>): JsonObject {
	const args: JsonObject = { id: mark.id };
	if (mark.target) args.target = mark.target;
	for (const key of ['offsetMs', 'speechEndMs', 'voiceMs', 'answerMs'] as const) {
		const value = mark[key];
		if (value !== undefined) args[key] = value;
	}
	return args;
}

/** The mark a stored call holds (re-checked: stored data), or undefined when it isn't one. */
export function readMark(call: ToolCall): DelegationMark | undefined {
	if (call.name !== DELEGATION_NAME || !isObject(call.args)) return undefined;
	const a = call.args;
	const id = typeof a.id === 'string' ? a.id : call.callId;
	return {
		id,
		startMs: call.startMs,
		...(typeof a.target === 'string' && { target: a.target }),
		...(ms(a.offsetMs) !== undefined && { offsetMs: ms(a.offsetMs) }),
		...(ms(a.speechEndMs) !== undefined && { speechEndMs: ms(a.speechEndMs) }),
		...(ms(a.voiceMs) !== undefined && { voiceMs: ms(a.voiceMs) }),
		...(ms(a.answerMs) !== undefined && { answerMs: ms(a.answerMs) })
	};
}
