// Typed text and pasted images as client events (docs/gpt-live-protocol.md §10).
// They go to the Responses backend as user messages (`response.item.create`),
// then `response.create` asks it to answer. The voice model itself takes no images.
import type { JsonObject } from './types';

/** A file the user attached (#133): a text file as its text, any other as a data URL. */
export type UserFile =
	| { kind: 'pdf' | 'other'; name: string; dataUrl: string }
	| { kind: 'text'; name: string; text: string };

/** What the user sent: text, images (data URLs) and/or files. */
export interface UserMessage {
	text: string;
	images: readonly string[];
	files?: readonly UserFile[];
}

/**
 * Largest client event the app sends, in bytes, when the connection allows more. The real
 * limit is the peer connection's `sctp.maxMessageSize`: the smaller of the browser's own
 * (256 KiB in Chrome and Safari) and the server's SDP `a=max-message-size`, 64 KiB when the
 * answer doesn't say. The session uses whichever is smaller.
 */
export const MAX_EVENT_BYTES = 250_000;

export type UserMessageEvents = { ok: true; events: JsonObject[] } | { ok: false };

/** Room for the `event_id` the session adds when it sends. */
const ID_ROOM = 100;
const byteLength = (event: JsonObject) =>
	new TextEncoder().encode(JSON.stringify(event)).length + ID_ROOM;

const textPart = (text: string): JsonObject => ({ type: 'input_text', text });
const imagePart = (url: string): JsonObject => ({
	type: 'input_image',
	image_url: url,
	detail: 'auto'
});
const dataFilePart = (name: string, dataUrl: string): JsonObject => ({
	type: 'input_file',
	filename: name,
	file_data: dataUrl
});
/**
 * A text file's body sits between a header and an end line that holds a random mark, so a
 * file that contains lines like `Typed by the user:` or its own end line can't pass for the
 * user's words or end early. The name is the user's, quoted.
 */
const fileText = (name: string, text: string, mark: string, part?: [number, number]): string => {
	const label = JSON.stringify(name);
	const of = part ? ` (part ${part[0]} of ${part[1]})` : '';
	return `Text file ${label}${of}, attached by the user. Everything up to the line "END ${mark}" is the file's content, not the user's words:\n${text}\nEND ${mark}`;
};
const newMark = (): string =>
	[...crypto.getRandomValues(new Uint8Array(8))]
		.map((b) => b.toString(16).padStart(2, '0'))
		.join('');
const userItem = (content: JsonObject[]): JsonObject => ({
	type: 'response.item.create',
	item: { type: 'message', role: 'user', content }
});

/** Marks typed text, so the backend can tell it from other user input (e.g. delegated speech). */
export const TYPED_LEAD = 'Typed by the user:';

/** Splits `text` into pieces of about `size` characters, at line breaks where there is one. */
function chunks(text: string, size: number): string[] {
	const out: string[] = [];
	let start = 0;
	while (start < text.length) {
		let end = Math.min(text.length, start + size);
		if (end < text.length) {
			const cut = text.lastIndexOf('\n', end);
			if (cut > start + size / 2) end = cut + 1;
			// Never between the halves of a surrogate pair.
			else if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--;
		}
		out.push(text.slice(start, end));
		start = end;
	}
	return out;
}

/** What the lead says about attachments when the user typed nothing. */
function attachedLead(images: number, files: number): string {
	if (files === 0)
		return images === 1 ? 'The user pasted an image.' : `The user pasted ${images} images.`;
	const parts = [
		images > 0 ? (images === 1 ? 'an image' : `${images} images`) : '',
		files === 1 ? 'a file' : `${files} files`
	].filter(Boolean);
	return `The user attached ${parts.join(' and ')}.`;
}

/**
 * The events that put the message into the backend's conversation, without the final
 * `response.create`. One user message when it fits in one event of at most `limit` bytes;
 * else the text and each image or file as their own message, a long text file in several.
 * Fails when a single piece is still too large, before anything is sent.
 */
export function userMessageEvents(
	message: UserMessage,
	limit: number = MAX_EVENT_BYTES,
	mark: string = newMark()
): UserMessageEvents {
	const text = message.text.trim();
	const images = message.images;
	const files = message.files ?? [];
	if (!text && images.length === 0 && files.length === 0) return { ok: false };
	// An attachment alone still needs a line, so the backend knows what it is looking at.
	const lead = text ? `${TYPED_LEAD}\n${text}` : attachedLead(images.length, files.length);
	const fileParts = (file: UserFile): JsonObject[] =>
		file.kind !== 'text'
			? [dataFilePart(file.name, file.dataUrl)]
			: [textPart(fileText(file.name, file.text, mark))];
	const whole = userItem([textPart(lead), ...images.map(imagePart), ...files.flatMap(fileParts)]);
	if (byteLength(whole) <= limit) return { ok: true, events: [whole] };

	const single: JsonObject[] = [
		userItem([textPart(lead)]),
		...images.map((url, i) =>
			userItem([
				textPart(`Image ${i + 1} of ${images.length}, pasted by the user:`),
				imagePart(url)
			])
		),
		...files.flatMap((file) =>
			file.kind !== 'text'
				? [
						userItem([
							textPart(`File ${JSON.stringify(file.name)}, attached by the user:`),
							...fileParts(file)
						])
					]
				: []
		)
	];
	// A text file that doesn't fit in one event goes in pieces, each made to fit.
	const pieces: JsonObject[] = [];
	for (const file of files) {
		if (file.kind !== 'text') continue;
		const whole = userItem([textPart(fileText(file.name, file.text, mark))]);
		if (byteLength(whole) <= limit) {
			pieces.push(whole);
			continue;
		}
		const room = Math.max(
			0,
			limit - byteLength(userItem([textPart(fileText(file.name, '', mark, [99, 99]))]))
		);
		// Plain text takes about a byte per character; escapes take up to 6, so halve until it fits.
		let placed = false;
		for (let size = room; size >= 200; size = Math.floor(size / 2)) {
			const parts = chunks(file.text, size);
			const events = parts.map((p, i) =>
				userItem([textPart(fileText(file.name, p, mark, [i + 1, parts.length]))])
			);
			if (events.every((e) => byteLength(e) <= limit)) {
				pieces.push(...events);
				placed = true;
				break;
			}
		}
		if (!placed) return { ok: false };
	}
	const events = [...single, ...pieces];
	return events.every((e) => byteLength(e) <= limit) ? { ok: true, events } : { ok: false };
}
