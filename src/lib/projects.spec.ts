import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, defaultProject } from '#lib/store/index.ts';
import { DEFAULT_PROJECT_INSTRUCTIONS } from '#lib/prompts/default-instructions.ts';
import { effectiveSettings, newProject, parseRepos } from './projects';

describe('effectiveSettings', () => {
	const global = {
		...DEFAULT_SETTINGS,
		reasoningModel: 'global-model',
		conversationLanguage: 'English'
	};

	it('uses global defaults without a project or overrides', () => {
		expect(effectiveSettings(global, undefined)).toEqual(global);
		expect(effectiveSettings(global, defaultProject())).toEqual(global);
	});

	it('applies project overrides', () => {
		const project = {
			...defaultProject(),
			reasoningModel: 'project-model',
			conversationLanguage: 'Hungarian'
		};
		const s = effectiveSettings(global, project);
		expect(s.reasoningModel).toBe('project-model');
		expect(s.conversationLanguage).toBe('Hungarian');
		expect(s.voiceModel).toBe(global.voiceModel);
	});

	it('turns web search on or off per project, else uses the global setting', () => {
		expect(effectiveSettings(global, defaultProject()).webSearch).toBe(true);
		const off = { ...global, webSearch: false };
		expect(effectiveSettings(off, defaultProject()).webSearch).toBe(false);
		expect(effectiveSettings(off, { ...defaultProject(), webSearch: true }).webSearch).toBe(true);
		expect(effectiveSettings(global, { ...defaultProject(), webSearch: false }).webSearch).toBe(
			false
		);
	});

	it('turns the whiteboard on or off per project, else uses the global setting (#136)', () => {
		expect(effectiveSettings(global, defaultProject()).whiteboard).toBe(true);
		const off = { ...global, whiteboard: false };
		expect(effectiveSettings(off, defaultProject()).whiteboard).toBe(false);
		expect(effectiveSettings(off, { ...defaultProject(), whiteboard: true }).whiteboard).toBe(true);
		expect(effectiveSettings(global, { ...defaultProject(), whiteboard: false }).whiteboard).toBe(
			false
		);
	});

	it('picks the delegation mode per project, else the global one (#138)', () => {
		expect(effectiveSettings(global, defaultProject()).delegationMode).toBe('responses');
		const client = { ...global, delegationMode: 'client' as const };
		expect(effectiveSettings(client, defaultProject()).delegationMode).toBe('client');
		expect(
			effectiveSettings(global, { ...defaultProject(), delegationMode: 'client' }).delegationMode
		).toBe('client');
		expect(
			effectiveSettings(client, { ...defaultProject(), delegationMode: 'responses' }).delegationMode
		).toBe('responses');
	});

	it('falls back to the global language when the project has none, and overrides it when set', () => {
		const hu = { ...global, conversationLanguage: 'Hungarian' };
		expect(effectiveSettings(hu, defaultProject()).conversationLanguage).toBe('Hungarian');
		const project = { ...defaultProject(), conversationLanguage: 'German' };
		expect(effectiveSettings(hu, project).conversationLanguage).toBe('German');
		expect(effectiveSettings(DEFAULT_SETTINGS, defaultProject()).conversationLanguage).toBe(
			'English'
		);
	});

	it('ignores blank overrides', () => {
		const project = { ...defaultProject(), reasoningModel: '  ', conversationLanguage: '' };
		expect(effectiveSettings(global, project)).toEqual(global);
	});
});

describe('parseRepos', () => {
	it('accepts owner/name, URLs, commas and newlines', () => {
		expect(
			parseRepos('DenesPal/live-agent-lab-web, https://github.com/a/b.git\nc/d/ junk  a/b')
		).toEqual(['DenesPal/live-agent-lab-web', 'a/b', 'c/d']);
	});
});

describe('newProject', () => {
	it('names untitled projects', () => {
		expect(newProject('p1', '  ', 5)).toEqual({
			id: 'p1',
			name: 'Untitled project',
			repos: [],
			instructions: DEFAULT_PROJECT_INSTRUCTIONS,
			createdAt: 5
		});
	});
});
