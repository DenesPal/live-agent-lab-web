// Web search and page reading (#38): OpenAI's built-in `web_search` tool in
// the Responses delegation (docs/architecture.md §8). OpenAI searches and opens
// pages on its side, so the browser never fetches a page (no CORS, no proxy);
// the page only sees `web_search_call` items and shows them as activity lines.
import type { ToolSpec } from '#lib/prompts/assemble.ts';
import { WEB_SEARCH } from '#lib/prompts/tools.ts';
import type { JsonObject, JsonValue } from '#lib/live/index.ts';

/** As in the OpenAI Playground example (docs/gpt-live-protocol.md §2). */
export const WEB_SEARCH_DEFINITION = { type: 'web_search' } as const;

/** The name stored on the tool call and shown as the activity line's tooltip. */
export const WEB_SEARCH_NAME = 'web_search';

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

/** The item's `action` without the (possibly long) source list: what the model asked for. */
export function webSearchArgs(item: JsonObject): JsonValue {
	if (!isObject(item.action)) return {};
	const action = { ...item.action };
	delete action.sources;
	return action;
}

/** Source URLs, when the API includes them (`action.sources`); otherwise null. */
export function webSearchSources(item: JsonObject): JsonValue {
	const action = isObject(item.action) ? item.action : undefined;
	if (!action || !Array.isArray(action.sources)) return null;
	const urls = action.sources
		.map((s) => (isObject(s) ? str(s.url) : undefined))
		.filter((u): u is string => !!u);
	return urls.length > 0 ? { sources: urls } : null;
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
