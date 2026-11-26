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

/** A file that was sent (#133). Only its name and size are kept, never the contents. */
export interface SentFile {
	name: string;
	/** Bytes. */
	size: number;
	kind: 'pdf' | 'text' | 'other';
}

export interface SentInput {
	text: string;
	images: SentImage[];
	files: SentFile[];
}

/** The tool call arguments for a sent message. Text is redacted: logs often hold keys. */
export function inputArgs(
	text: string,
	images: readonly SentImage[],
	files: readonly SentFile[] = []
): JsonValue {
	return {
		text: redactText(text.trim()).slice(0, INPUT_TEXT_LIMIT),
		images: images.map((i) => ({ name: i.name, thumb: i.thumb })),
		// Added only when there are files, so a message without any is stored as before.
		...(files.length > 0 && {
			files: files.map((f) => ({ name: f.name, size: f.size, kind: f.kind }))
		})
	};
}

export function inputLabel(text: string, imageCount: number, fileCount = 0): string {
	const things = [
		text.trim() ? 'text' : '',
		imageCount === 0 ? '' : imageCount === 1 ? '1 image' : `${imageCount} images`,
		fileCount === 0 ? '' : fileCount === 1 ? '1 file' : `${fileCount} files`
	].filter(Boolean);
	if (things.length === 0) return 'You sent text';
	const last = things.pop();
	return `You sent ${things.length > 0 ? `${things.join(', ')} and ` : ''}${last}`;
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
	const files = (Array.isArray(args.files) ? args.files : []).flatMap((f): SentFile[] =>
		isObject(f) && typeof f.name === 'string'
			? [
					{
						name: f.name,
						size: typeof f.size === 'number' && f.size >= 0 ? f.size : 0,
						kind: f.kind === 'pdf' || f.kind === 'other' ? f.kind : 'text'
					}
				]
			: []
	);
	return text || images.length > 0 || files.length > 0 ? { text, images, files } : undefined;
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
	// Names are quoted like the text; the contents stay out.
	const files =
		input.files.length === 0
			? ''
			: ` [files: ${input.files.map((f) => JSON.stringify(f.name)).join(', ')}]`;
	return `User (typed): ${JSON.stringify(input.text)}${images}${files}`;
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
		const f = input.files.length;
		if (n > 0 && f > 0) return `Sent ${n + f} attachments`;
		if (f > 0) return f === 1 ? `Sent ${input.files[0].name}` : `Sent ${f} files`;
		return n === 1 ? 'Sent an image' : `Sent ${n} images`;
	}
	return undefined;
}
