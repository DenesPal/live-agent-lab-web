import { describe, expect, it } from 'vitest';
import { assembleSessionConfig, voicePrompt, backendPrompt } from '#lib/prompts/assemble.ts';
import type { JsonObject } from '#lib/live/index.ts';
import { DEFAULT_SETTINGS, defaultProject } from '#lib/store/index.ts';
import {
	WEB_SEARCH_DEFINITION,
	webSearchArgs,
	webSearchLabel,
	webSearchSources,
	webSearchTool
} from './web-search';

describe('web_search', () => {
	it('is the built-in tool from the Playground example, needing no token or repos', () => {
		expect(WEB_SEARCH_DEFINITION).toEqual({ type: 'web_search' });
		const spec = webSearchTool();
		expect(spec.definition).toEqual({ type: 'web_search' });
		expect(spec.usesRepos).toBeUndefined();
	});

	it('goes into the delegation tools and both prompts', () => {
		const ctx = {
			settings: DEFAULT_SETTINGS,
			project: defaultProject(),
			globalMemory: '',
			projectMemory: '',
			tools: [webSearchTool()]
		};
		const config = assembleSessionConfig(ctx);
		expect(config.delegation).toMatchObject({
			responses: { tools: [{ type: 'web_search' }], tool_choice: 'auto' }
		});
		expect(voicePrompt(ctx)).toContain("never say you can't browse");
		expect(voicePrompt(ctx)).not.toContain('GitHub repositories:');
		expect(backendPrompt(ctx)).toContain('web_search: search the public web');
	});

	it('labels searches, page reads and finds', () => {
		const search = { type: 'web_search_call', action: { type: 'search', query: 'svelte 5 runes' } };
		expect(webSearchLabel(search, false)).toBe('Searching the web for “svelte 5 runes”…');
		expect(webSearchLabel(search, true)).toBe('Searched the web for “svelte 5 runes”');
		const queries = { action: { type: 'search', queries: ['', 'idb upgrade'] } };
		expect(webSearchLabel(queries, true)).toBe('Searched the web for “idb upgrade”');
		const open = { action: { type: 'open_page', url: 'https://www.svelte.dev/docs/kit' } };
		expect(webSearchLabel(open, false)).toBe('Reading svelte.dev…');
		expect(webSearchLabel(open, true)).toBe('Read svelte.dev');
		const find = {
			action: { type: 'find_in_page', url: 'https://example.com/a', pattern: 'adapter' }
		};
		expect(webSearchLabel(find, true)).toBe('Searched example.com for “adapter”');
	});

	it('falls back to a generic line without a known action, and clips long text', () => {
		expect(webSearchLabel({}, false)).toBe('Searching the web…');
		expect(webSearchLabel({ action: { type: 'open_page' } }, true)).toBe('Read a web page');
		expect(webSearchLabel({ action: { type: 'something_new' } }, true)).toBe('Searched the web');
		const long = webSearchLabel({ action: { type: 'search', query: 'q '.repeat(100) } }, true);
		expect(long.length).toBeLessThan(110);
		expect(long).toMatch(/…”$/);
		expect(webSearchLabel({ action: { type: 'open_page', url: 'not a url' } }, true)).toBe(
			'Read not a url'
		);
	});

	it('keeps the action as args and the source URLs as the result', () => {
		const item: JsonObject = {
			action: {
				type: 'search',
				query: 'x',
				sources: [{ type: 'url', url: 'https://a.example/' }, { type: 'url' }, 'junk']
			}
		};
		expect(webSearchArgs(item)).toEqual({ type: 'search', query: 'x' });
		expect(webSearchSources(item)).toEqual({ sources: ['https://a.example/'] });
		expect(webSearchArgs({})).toEqual({});
		expect(webSearchSources({ action: { type: 'search' } })).toBeNull();
	});
});
