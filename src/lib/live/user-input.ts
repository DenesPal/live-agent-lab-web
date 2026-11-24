// Typed text and pasted images as client events (docs/gpt-live-protocol.md §10).
// They go to the Responses backend as user messages (`response.item.create`),
// then `response.create` asks it to answer. The voice model itself takes no images.
import type { JsonObject } from './types';

/** What the user sent: text and/or images (data URLs). */
export interface UserMessage {
	text: string;
	images: readonly string[];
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
const userItem = (content: JsonObject[]): JsonObject => ({
	type: 'response.item.create',
	item: { type: 'message', role: 'user', content }
});

/** Marks typed text, so the backend can tell it from other user input (e.g. delegated speech). */
export const TYPED_LEAD = 'Typed by the user:';

/**
 * The events that put the message into the backend's conversation, without the final
 * `response.create`. One user message when it fits in one event of at most `limit` bytes;
 * else the text and each image as their own message. Fails when a single piece is still too
 * large, before anything is sent.
 */
export function userMessageEvents(
	message: UserMessage,
	limit: number = MAX_EVENT_BYTES
): UserMessageEvents {
	const text = message.text.trim();
	const images = message.images;
	if (!text && images.length === 0) return { ok: false };
	// An image alone still needs a line, so the backend knows what it is looking at.
	const lead = text
		? `${TYPED_LEAD}\n${text}`
		: images.length === 1
			? 'The user pasted an image.'
			: `The user pasted ${images.length} images.`;
	const whole = userItem([textPart(lead), ...images.map(imagePart)]);
	if (byteLength(whole) <= limit) return { ok: true, events: [whole] };

	const events = [
		userItem([textPart(lead)]),
		...images.map((url, i) =>
			userItem([
				textPart(`Image ${i + 1} of ${images.length}, pasted by the user:`),
				imagePart(url)
			])
		)
	];
	return events.every((e) => byteLength(e) <= limit) ? { ok: true, events } : { ok: false };
}
