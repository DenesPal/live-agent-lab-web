// The OpenAI models available to a key (GET /v1/models), for the model dropdowns.
// Pure and UI-independent; the fetch is injected so tests can mock it.
import { apiErrorMessage } from '#lib/live/index.ts';
import { redactSecret, redactText } from '#lib/redact.ts';

/** Which setting a dropdown is for: the GPT-Live voice model, or a text model (reasoning, summary). */
export type ModelKind = 'voice' | 'text';

export interface FetchModelsDeps {
	fetch: (input: string, init?: RequestInit) => Promise<Response>;
	/** Without a trailing slash, already checked with `apiBaseProblem`. */
	apiBase: string;
	apiKey: string;
	signal?: AbortSignal;
	/** Gives up after this long, so a stalled endpoint can't leave the list loading forever. */
	timeoutMs?: number;
}

export const MODELS_TIMEOUT_MS = 15_000;

export class ModelsError extends Error {
	override name = 'ModelsError';
}

const byId = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });

/** The model ids in a `/v1/models` reply, sorted and without duplicates; throws on another shape. */
export function parseModelList(json: unknown): string[] {
	const data = (json as { data?: unknown } | null)?.data;
	if (!Array.isArray(data)) throw new ModelsError('The models list has an unexpected shape.');
	const ids = data
		.map((m) => (m as { id?: unknown } | null)?.id)
		.filter((id): id is string => typeof id === 'string' && id.trim() !== '')
		.map((id) => id.trim());
	return [...new Set(ids)].sort(byId);
}

/** Lists the models the key can use. Errors are ModelsError with secrets redacted. */
export async function fetchModelIds(deps: FetchModelsDeps): Promise<string[]> {
	// Also hide this exact key, even when it doesn't look like an OpenAI key (another provider).
	const hide = (text: string) =>
		redactText(deps.apiKey ? text.split(deps.apiKey).join(redactSecret(deps.apiKey)) : text);
	const timeout = AbortSignal.timeout(deps.timeoutMs ?? MODELS_TIMEOUT_MS);
	const signal = deps.signal ? AbortSignal.any([deps.signal, timeout]) : timeout;
	let response: Response;
	let body: string;
	try {
		response = await deps.fetch(`${deps.apiBase}/v1/models`, {
			headers: { Authorization: `Bearer ${deps.apiKey}` },
			// "Refresh models" must reach the endpoint, not the HTTP cache.
			cache: 'no-store',
			signal
		});
		body = await response.text();
	} catch (e) {
		if (timeout.aborted) throw new ModelsError(`${deps.apiBase} did not answer in time.`);
		throw new ModelsError(
			`Could not reach ${deps.apiBase}: ${hide(e instanceof Error ? e.message : String(e))}`
		);
	}
	if (!response.ok) {
		// Hide the key before apiErrorMessage cuts a plain-text body: a cut could leave part of it.
		throw new ModelsError(hide(apiErrorMessage(response.status, hide(body)).message));
	}
	let json: unknown;
	try {
		json = JSON.parse(body);
	} catch {
		throw new ModelsError('The models list was not JSON.');
	}
	return parseModelList(json);
}

const tokens = (id: string) => id.toLowerCase().split(/[^a-z0-9]+/);

/** GPT-Live (and realtime) speech-to-speech models. */
export function isVoiceModel(id: string): boolean {
	return tokens(id).some((t) => t === 'live' || t === 'realtime');
}

// Models that can't answer a Responses text request: embeddings, speech, images, moderation…
const NOT_TEXT = new Set([
	'embedding',
	'embed',
	'tts',
	'whisper',
	'transcribe',
	'audio',
	'speech',
	'dall',
	'image',
	'sora',
	'moderation',
	'babbage',
	'davinci'
]);

/** Likely usable as a Responses text model (reasoning, summary). A guess from the id. */
export function isTextModel(id: string): boolean {
	if (isVoiceModel(id)) return false;
	return !tokens(id).some((t) => NOT_TEXT.has(t));
}

export interface ModelOptions {
	/** The models that fit this setting, by the id heuristics above. */
	suggested: string[];
	/** Everything else the key can use; the heuristics are guesses, so nothing is hidden. */
	other: string[];
	/** The current value when the key's list doesn't include it (kept selectable, never dropped). */
	unlisted?: string;
}

/** Splits a model list for one dropdown, keeping the current value selectable. */
export function modelOptions(
	ids: readonly string[],
	kind: ModelKind,
	current: string
): ModelOptions {
	const fits = kind === 'voice' ? isVoiceModel : isTextModel;
	const value = current.trim();
	return {
		suggested: ids.filter(fits),
		other: ids.filter((id) => !fits(id)),
		unlisted: value && !ids.includes(value) ? value : undefined
	};
}
