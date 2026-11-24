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
 * Largest client event, in bytes. A WebRTC data channel's message limit is 256 KiB in
 * Chrome and Safari (the peer connection's `sctp.maxMessageSize`); stay under it.
 */
export const MAX_EVENT_BYTES = 250_000;

export type UserMessageEvents = { ok: true; events: JsonObject[] } | { ok: false };

const byteLength = (event: JsonObject) => new TextEncoder().encode(JSON.stringify(event)).length;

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

/**
 * The events that put the message into the backend's conversation, without the final
 * `response.create`. One user message when it fits in one event; else the text and each
 * image as their own message. Fails when a single piece is still too large.
 */
export function userMessageEvents(message: UserMessage): UserMessageEvents {
	const text = message.text.trim();
	const images = message.images;
	if (!text && images.length === 0) return { ok: false };
	// An image alone still needs a line, so the backend knows what it is looking at.
	const lead =
		text ||
		(images.length === 1
			? 'The user pasted an image.'
			: `The user pasted ${images.length} images.`);
	const whole = userItem([textPart(lead), ...images.map(imagePart)]);
	if (byteLength(whole) <= MAX_EVENT_BYTES) return { ok: true, events: [whole] };

	const events = [
		userItem([textPart(lead)]),
		...images.map((url, i) =>
			userItem([
				textPart(`Image ${i + 1} of ${images.length}, pasted by the user:`),
				imagePart(url)
			])
		)
	];
	return events.every((e) => byteLength(e) <= MAX_EVENT_BYTES)
		? { ok: true, events }
		: { ok: false };
}
