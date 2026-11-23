// Web search and page reading (#38): OpenAI's built-in `web_search` tool in
// the Responses delegation (docs/architecture.md §8). OpenAI searches and opens
// pages on its side, so the browser never fetches a page (no CORS, no proxy);
// the page only sees `web_search_call` items and shows them as activity lines.
import type { ToolSpec } from '#lib/prompts/assemble.ts';
import { WEB_SEARCH } from '#lib/prompts/tools.ts';
import type { JsonObject, JsonValue } from '#lib/live/index.ts';
import { redactText } from '#lib/redact.ts';

/** As in the OpenAI Playground example (docs/gpt-live-protocol.md §2). */
export const WEB_SEARCH_DEFINITION = { type: 'web_search' } as const;

/** The name stored on the tool call and shown as the activity line's tooltip. */
export const WEB_SEARCH_NAME = 'web_search';
/** The "Sources" line under an answer that cites web pages. */
export const WEB_SOURCES_NAME = 'web_search.sources';

/** A page shown as a link: an http(s) URL and, when known, its title. */
export interface WebSource {
	url: string;
	title?: string;
}

/** Most links on one "Sources" line. */
export const SOURCES_LIMIT = 8;

export function webSearchTool(): ToolSpec {
	return {
		definition: { ...WEB_SEARCH_DEFINITION },
		voiceHint: WEB_SEARCH.voiceHint,
		backendHint: WEB_SEARCH.backendHint
	};
}

const isObject = (v: JsonValue | undefined): v is JsonObject =>
	typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: JsonValue | undefined): string | undefined =>
	typeof v === 'string' && v.trim() ? v.trim() : undefined;

/** Longest query or pattern quoted in an activity line, in characters. */
const QUOTE_LIMIT = 80;

function quote(text: string): string {
	const flat = text.replace(/\s+/g, ' ');
	return `“${flat.length <= QUOTE_LIMIT ? flat : `${flat.slice(0, QUOTE_LIMIT - 1).trimEnd()}…`}”`;
}

/** A page's host for the activity line ("svelte.dev"), or the raw text when it isn't a URL. */
function site(url: string): string {
	try {
		return new URL(url).hostname.replace(/^www\./, '') || url;
	} catch {
		return url.length <= QUOTE_LIMIT ? url : `${url.slice(0, QUOTE_LIMIT - 1)}…`;
	}
}

/**
 * The item's `action` without the (possibly long) source list: what the model
 * asked for. Strings are redacted: a URL the user gave may carry a token, and
 * args are stored and sent to the stop hook.
 */
export function webSearchArgs(item: JsonObject): JsonObject {
	if (!isObject(item.action)) return {};
	const action: JsonObject = {};
	for (const [key, value] of Object.entries(item.action)) {
		if (key === 'sources') continue;
		action[key] = redactJson(value);
	}
	return action;
}

function redactJson(value: JsonValue): JsonValue {
	if (typeof value === 'string') return redactText(value);
	if (Array.isArray(value)) return value.map(redactJson);
	if (isObject(value)) {
		return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactJson(v)]));
	}
	return value;
}

/** Whether a done `web_search_call` failed: `failed` or `incomplete`. */
export function webSearchFailed(item: JsonObject): boolean {
	return item.status === 'failed' || item.status === 'incomplete';
}

/** The error line when the API reports a failed call without a message. */
export function webSearchFailure(item: JsonObject): string {
	const type = isObject(item.action) ? item.action.type : undefined;
	return type === 'open_page' || type === 'find_in_page'
		? "Couldn't open the page."
		: 'The web search failed.';
}

/**
 * Source URLs, when the API includes them (`action.sources`); otherwise null.
 * ❓ The Responses API only sends them when the request asks for
 * `include: ['web_search_call.action.sources']`, which the delegation config
 * doesn't send (unknown whether GPT-Live accepts it), so this is usually null.
 */
export function webSearchSources(item: JsonObject): JsonValue {
	const action = isObject(item.action) ? item.action : undefined;
	if (!action || !Array.isArray(action.sources)) return null;
	return sourcesResult(action.sources);
}

/**
 * The pages an answer cites: `url_citation` annotations on the backend's
 * `message` item (`content[].annotations[]`). OpenAI asks apps that show
 * web-search answers to show these as clickable links. ❓ Shape from the
 * Responses API docs; not yet seen in a GPT-Live log.
 */
export function citedSources(item: JsonObject): JsonValue {
	const content = Array.isArray(item.content) ? item.content : [];
	const annotations = content.flatMap((c) =>
		isObject(c) && Array.isArray(c.annotations) ? c.annotations : []
	);
	return sourcesResult(annotations.filter((a) => isObject(a) && a.type === 'url_citation'));
}

/** `{ sources: WebSource[] }` from raw source objects (http(s) only, deduplicated), or null. */
function sourcesResult(raw: readonly JsonValue[]): JsonValue {
	const seen = new Set<string>();
	const sources: JsonObject[] = [];
	for (const s of raw) {
		if (!isObject(s)) continue;
		const url = safeUrl(str(s.url));
		if (!url || seen.has(url)) continue;
		seen.add(url);
		const title = str(s.title);
		sources.push(title ? { url, title: redactText(title) } : { url });
		if (sources.length >= SOURCES_LIMIT) break;
	}
	return sources.length > 0 ? { sources } : null;
}

/** The URL when it is http(s) and carries no secret; it may end up in an href. */
function safeUrl(raw: string | undefined): string | undefined {
	if (!raw) return undefined;
	try {
		const url = new URL(raw);
		if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
		return redactText(url.href) === url.href ? url.href : undefined;
	} catch {
		return undefined;
	}
}

/** The links to show for a stored web-search call or sources line (re-checked: stored data). */
export function linkSources(result: JsonValue | undefined): (WebSource & { label: string })[] {
	if (!isObject(result) || !Array.isArray(result.sources)) return [];
	return result.sources.flatMap((s) => {
		const url = isObject(s) ? safeUrl(str(s.url)) : undefined;
		if (!isObject(s) || !url) return [];
		const title = str(s.title);
		return [{ url, ...(title ? { title } : {}), label: title ?? site(url) }];
	});
}

/**
 * The activity line for a `web_search_call` item. ❓ Field names as in the
 * Responses API (`action.type` search / open_page / find_in_page, `query` or
 * `queries`, `url`, `pattern`); not yet seen in a GPT-Live session log. The
 * action may only arrive with the `done` event, so an unknown or missing one
 * falls back to a generic line.
 */
export function webSearchLabel(item: JsonObject, done: boolean): string {
	const action = isObject(item.action) ? item.action : undefined;
	const type = str(action?.type);
	const queries = Array.isArray(action?.queries) ? action.queries : [];
	const query = str(action?.query) ?? str(queries.find((q) => str(q) !== undefined));
	const url = str(action?.url);
	const end = done ? '' : '…';
	if (type === 'open_page' && url) return `${done ? 'Read' : 'Reading'} ${site(url)}${end}`;
	if (type === 'find_in_page' && url) {
		const pattern = str(action?.pattern);
		const what = pattern ? ` for ${quote(pattern)}` : '';
		return `${done ? 'Searched' : 'Searching'} ${site(url)}${what}${end}`;
	}
	if (query)
		return `${done ? 'Searched the web for' : 'Searching the web for'} ${quote(query)}${end}`;
	if (type === 'open_page') return done ? 'Read a web page' : 'Reading a web page…';
	return done ? 'Searched the web' : 'Searching the web…';
}
