// The reasoning model's answer to a delegated turn (#107): the backend's
// `message` item, kept as a tool call so the work panel can show it in order
// and a reload keeps it, without a new store entity.
import type { JsonObject, JsonValue } from '#lib/live/index.ts';
import { redactText } from '#lib/redact.ts';

/** The name stored on the tool call that holds a reasoning reply. */
export const REASONING_REPLY_NAME = 'reasoning.reply';

/** Most characters kept of one reply. */
export const REPLY_LIMIT = 20_000;

/** The reply text of a backend `message` item (its `output_text` parts), redacted, or null. */
export function replyResult(item: JsonObject): JsonValue {
	if (item.role !== undefined && item.role !== 'assistant') return null;
	const content = Array.isArray(item.content) ? item.content : [];
	const text = content
		.flatMap((part) =>
			typeof part === 'object' &&
			part !== null &&
			!Array.isArray(part) &&
			part.type === 'output_text' &&
			typeof part.text === 'string'
				? [part.text]
				: []
		)
		.join('\n')
		.trim();
	if (!text) return null;
	// Redact before cutting: a cut can split a key so the pattern no longer matches.
	const safe = redactText(text);
	return { text: safe.length <= REPLY_LIMIT ? safe : `${safe.slice(0, REPLY_LIMIT - 1)}…` };
}

/** The text of a stored reply call (re-checked: stored data), or undefined. */
export function replyText(result: JsonValue | undefined): string | undefined {
	if (typeof result !== 'object' || result === null || Array.isArray(result)) return undefined;
	return typeof result.text === 'string' && result.text.trim() ? result.text : undefined;
}
