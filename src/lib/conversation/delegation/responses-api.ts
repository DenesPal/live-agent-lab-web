// One `POST /v1/responses` from the browser for client delegation (#138, #156). Unlike the stop
// hook's (docs/gpt-live-protocol.md §7) it is streamed, so the loop can show the tool calls
// while the model works (§11).
import { apiErrorMessage, type JsonObject } from '#lib/live/index.ts';
import { redactText } from '#lib/redact.ts';

/** A failed backend request: the message is redacted and fit to show. */
export class BackendError extends Error {
	override name = 'BackendError';
	constructor(
		message: string,
		readonly code?: string
	) {
		super(message);
	}
}

export interface ResponsesTransport {
	fetch: typeof fetch;
	apiBase: string;
	apiKey: string;
	signal: AbortSignal;
}

const isObject = (v: unknown): v is JsonObject =>
	typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * One request with `stream: true`: reads the server-sent events and returns the response of
 * the terminal event (`response.completed`, `response.incomplete` or `response.failed`).
 * `onEvent` sees every other event with a string `type` as it arrives (the loop shows tool
 * calls from them). An `error` event, a stream that ends before a terminal event and a
 * connection that drops half way are `BackendError`s; an abort rethrows as it is.
 */
export async function streamResponse(
	t: ResponsesTransport,
	body: JsonObject,
	onEvent: (event: JsonObject) => void
): Promise<JsonObject> {
	let response: Response;
	try {
		response = await t.fetch(`${t.apiBase}/v1/responses`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t.apiKey}` },
			body: JSON.stringify({ ...body, stream: true }),
			signal: t.signal
		});
	} catch (e) {
		if (t.signal.aborted) throw e;
		throw new BackendError(
			`Could not reach ${t.apiBase}: ${redactText(e instanceof Error ? e.message : String(e))}`
		);
	}
	if (!response.ok) {
		const { message, code } = apiErrorMessage(response.status, await response.text());
		throw new BackendError(message, code);
	}
	if (!response.body) throw new BackendError('The reply had no stream.');

	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let buffer = '';
	try {
		for (;;) {
			let chunk: ReadableStreamReadResult<Uint8Array>;
			try {
				chunk = await reader.read();
			} catch (e) {
				if (t.signal.aborted) throw e;
				throw new BackendError(
					`The reply stream was cut off: ${redactText(e instanceof Error ? e.message : String(e))}`
				);
			}
			buffer += decoder.decode(chunk.value, { stream: !chunk.done });
			// Events end at a blank line; the last piece may be incomplete.
			const parts = buffer.split(/\r?\n\r?\n/);
			buffer = chunk.done ? '' : (parts.pop() ?? '');
			for (const part of parts) {
				const done = handleEvent(part, onEvent);
				if (done) return done;
			}
			if (chunk.done) break;
		}
	} finally {
		// Stops the download when we leave early (a terminal event, an error, an abort).
		reader.cancel().catch(() => {});
	}
	throw new BackendError('The reply stream ended before the response was complete.');
}

const TERMINAL = new Set(['response.completed', 'response.incomplete', 'response.failed']);

/** One server-sent event: the response when it ends the stream, else undefined. */
function handleEvent(raw: string, onEvent: (event: JsonObject) => void): JsonObject | undefined {
	const data = raw
		.split(/\r?\n/)
		.filter((line) => line.startsWith('data:'))
		.map((line) => line.slice(5).replace(/^ /, ''))
		.join('\n');
	if (!data || data === '[DONE]') return undefined;
	let event: unknown;
	try {
		event = JSON.parse(data);
	} catch {
		return undefined; // a piece we can't read: the terminal event is what counts
	}
	if (!isObject(event) || typeof event.type !== 'string') return undefined;
	if (event.type === 'error') {
		// The reference has the fields at the top; the error may also come nested as `error`.
		const nested = isObject(event.error) ? event.error : {};
		const message = [event.message, nested.message].find((m) => typeof m === 'string');
		const code = [event.code, nested.code].find((c) => typeof c === 'string');
		throw new BackendError(
			redactText(typeof message === 'string' ? message : 'The stream reported an error.'),
			typeof code === 'string' ? code : undefined
		);
	}
	if (TERMINAL.has(event.type)) {
		const response = event.response;
		if (!isObject(response)) throw new BackendError('The reply had no response.');
		if (response.status !== 'failed' && !Array.isArray(response.output)) {
			throw new BackendError('The reply had no output.');
		}
		// The event names the outcome, whatever the object's own `status` says.
		return event.type === 'response.completed'
			? response
			: { ...response, status: event.type.slice('response.'.length) };
	}
	onEvent(event);
	return undefined;
}

/** The output items of a reply (objects only). */
export function outputItems(response: JsonObject): JsonObject[] {
	return Array.isArray(response.output) ? response.output.filter(isObject) : [];
}

/** The reply's `error` as a redacted message, when it failed. */
export function responseFailure(response: JsonObject): string | undefined {
	if (response.status !== 'failed') return undefined;
	const error = response.error;
	const message =
		isObject(error) && typeof error.message === 'string' ? error.message : 'The response failed.';
	return redactText(message);
}
