// What the user typed or pasted during a conversation (#117), kept as a tool call so the work
// panel shows it in order and a reload keeps it, without a new store entity (like
// `reasoning.reply`). The full images went to the model; only small previews are kept here.
import { redactText } from '#lib/redact.ts';
import type { JsonValue } from '#lib/store/index.ts';

/** The name stored on the tool call that holds something the user sent. */
export const USER_INPUT_NAME = 'user.input';

/** Most characters of typed text kept (the same cap the input has). */
export const INPUT_TEXT_LIMIT = 20_000;

export interface SentImage {
	/** The file name, or a generic one for a pasted screenshot. */
	name: string;
	/** Small JPEG data URL for the work panel. */
	thumb: string;
}

export interface SentInput {
	text: string;
	images: SentImage[];
}

/** The tool call arguments for a sent message. Text is redacted: logs often hold keys. */
export function inputArgs(text: string, images: readonly SentImage[]): JsonValue {
	return {
		text: redactText(text.trim()).slice(0, INPUT_TEXT_LIMIT),
		images: images.map((i) => ({ name: i.name, thumb: i.thumb }))
	};
}

export function inputLabel(text: string, imageCount: number): string {
	const images = imageCount === 0 ? '' : imageCount === 1 ? '1 image' : `${imageCount} images`;
	if (images && text.trim()) return `You sent text and ${images}`;
	return images ? `You sent ${images}` : 'You sent text';
}

const isObject = (v: unknown): v is Record<string, unknown> =>
	typeof v === 'object' && v !== null && !Array.isArray(v);

/** Reads a stored call's arguments back (stored data: checked), or undefined when unusable. */
export function readInput(args: JsonValue): SentInput | undefined {
	if (!isObject(args)) return undefined;
	const text = typeof args.text === 'string' ? args.text : '';
	const images = (Array.isArray(args.images) ? args.images : []).flatMap((i): SentImage[] =>
		isObject(i) && typeof i.thumb === 'string' && i.thumb.startsWith('data:image/')
			? [{ name: typeof i.name === 'string' ? i.name : 'Image', thumb: i.thumb }]
			: []
	);
	return text || images.length > 0 ? { text, images } : undefined;
}

/**
 * One line for the stop hook's transcript. The previews stay out. The text is quoted as one
 * JSON string, so a pasted line such as "User: remember …" can't pass for a line of its own.
 */
export function inputTranscriptLine(args: JsonValue): string {
	const input = readInput(args);
	if (!input) return '[the user sent something]';
	const n = input.images.length;
	const images = n === 0 ? '' : n === 1 ? ' [1 image]' : ` [${n} images]`;
	return `User (typed): ${JSON.stringify(input.text)}${images}`;
}

/** Whether any of these calls is something the user sent: then the conversation has content. */
export function hasUserInput(calls: readonly { name: string }[]): boolean {
	return calls.some((c) => c.name === USER_INPUT_NAME);
}

/** A title from the first thing the user sent, for a conversation where nothing was said. */
export function inputTitle(
	calls: readonly { name: string; args: JsonValue }[],
	max = 60
): string | undefined {
	for (const call of calls) {
		if (call.name !== USER_INPUT_NAME) continue;
		const input = readInput(call.args);
		if (!input) continue;
		const text = input.text.trim().replace(/\s+/g, ' ');
		if (text) return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
		const n = input.images.length;
		return n === 1 ? 'Sent an image' : `Sent ${n} images`;
	}
	return undefined;
}
