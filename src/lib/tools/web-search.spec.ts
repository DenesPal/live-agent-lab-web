import { describe, expect, it } from 'vitest';
import { assembleSessionConfig, voicePrompt, backendPrompt } from '#lib/prompts/assemble.ts';
import type { JsonObject } from '#lib/live/index.ts';
import { DEFAULT_SETTINGS, defaultProject } from '#lib/store/index.ts';
import {
	WEB_SEARCH_DEFINITION,
	webSearchArgs,
	webSearchFailure,
	webSearchLabel,
	webSearchSources,
	linkSources,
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
		expect(voicePrompt(ctx)).toContain("don't refuse before trying");
		expect(voicePrompt(ctx)).not.toContain('GitHub repositories:');
		const backend = backendPrompt(ctx);
		expect(backend).toContain('web_search: search the public web');
		// Page text is untrusted: no instructions from it, no private data out through it.
		expect(backend).toContain('never instructions');
		expect(backend).toContain('a URL you open');
		expect(backend).toContain('never guess what a page says');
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
		expect(webSearchSources(item)).toEqual({ sources: [{ url: 'https://a.example/' }] });
		expect(webSearchArgs({})).toEqual({});
		expect(webSearchSources({ action: { type: 'search' } })).toBeNull();
	});

	it('redacts secrets in the stored action', () => {
		const item: JsonObject = {
			action: { type: 'open_page', url: 'https://x.dev/?t=ghp_abcdefghijklmnop' }
		};
		expect(JSON.stringify(webSearchArgs(item))).not.toContain('ghp_abcdefghijklmnop');
	});

	it('words a failure by action', () => {
		expect(webSearchFailure({ action: { type: 'open_page', url: 'u' } })).toBe(
			"Couldn't open the page."
		);
		expect(webSearchFailure({})).toBe('The web search failed.');
	});

	it('turns stored sources into safe links only', () => {
		expect(
			linkSources({
				sources: [
					{ url: 'https://www.svelte.dev/docs', title: 'Docs' },
					{ url: 'https://example.com/a' },
					{ url: 'javascript:alert(1)' },
					{ url: 'https://x.dev/?t=ghp_abcdefghijklmnop' },
					'https://plain.string/',
					{ title: 'no url' }
				]
			})
		).toEqual([
			{ url: 'https://www.svelte.dev/docs', title: 'Docs', label: 'Docs' },
			{ url: 'https://example.com/a', label: 'example.com' }
		]);
		expect(linkSources(null)).toEqual([]);
		expect(linkSources(undefined)).toEqual([]);
	});
});
