import { describe, expect, it } from 'vitest';
import { effectiveSettings } from '#lib/projects.ts';
import { DEFAULT_SETTINGS, defaultProject } from '#lib/store/index.ts';
import { githubTool } from './github.ts';
import { hostedTools } from './hosted.ts';
import { WEB_SEARCH_DEFINITION } from './web-search.ts';

const types = (specs: ReturnType<typeof hostedTools>) => specs.map((s) => s.definition.type);

describe('hostedTools', () => {
	it('offers web search by default', () => {
		expect(hostedTools(DEFAULT_SETTINGS, undefined).map((s) => s.definition)).toEqual([
			WEB_SEARCH_DEFINITION
		]);
	});

	it('leaves web search out when the setting is off', () => {
		expect(hostedTools({ webSearch: false }, undefined)).toEqual([]);
	});

	it('keeps GitHub first and independent of web search', () => {
		const github = githubTool('token', ['a/b']);
		expect(github).toBeDefined();
		expect(types(hostedTools({ webSearch: true }, github))).toEqual(['mcp', 'web_search']);
		expect(types(hostedTools({ webSearch: false }, github))).toEqual(['mcp']);
	});

	it('follows the project override over the global setting', () => {
		const off = { ...DEFAULT_SETTINGS, webSearch: false };
		const on = { ...DEFAULT_SETTINGS, webSearch: true };
		const project = defaultProject();
		expect(hostedTools(effectiveSettings(off, project), undefined)).toEqual([]);
		expect(
			types(hostedTools(effectiveSettings(off, { ...project, webSearch: true }), undefined))
		).toEqual(['web_search']);
		expect(hostedTools(effectiveSettings(on, { ...project, webSearch: false }), undefined)).toEqual(
			[]
		);
	});
});
