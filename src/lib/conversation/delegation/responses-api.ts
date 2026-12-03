// One `POST /v1/responses` from the browser for client delegation (#138), as the stop hook
// makes them (docs/gpt-live-protocol.md §7), not streamed: the reply is read when it is whole.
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

export async function postResponse(t: ResponsesTransport, body: JsonObject): Promise<JsonObject> {
	let response: Response;
	try {
		response = await t.fetch(`${t.apiBase}/v1/responses`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t.apiKey}` },
			body: JSON.stringify(body),
			signal: t.signal
		});
	} catch (e) {
		if (t.signal.aborted) throw e;
		throw new BackendError(
			`Could not reach ${t.apiBase}: ${redactText(e instanceof Error ? e.message : String(e))}`
		);
	}
	const text = await response.text();
	if (!response.ok) {
		const { message, code } = apiErrorMessage(response.status, text);
		throw new BackendError(message, code);
	}
	let json: unknown;
	try {
		json = JSON.parse(text);
	} catch {
		throw new BackendError('The reply was not JSON.');
	}
	if (!isObject(json) || !Array.isArray(json.output)) {
		throw new BackendError('The reply had no output.');
	}
	return json;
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
