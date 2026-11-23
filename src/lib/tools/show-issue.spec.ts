import { describe, expect, it } from 'vitest';
import type { IssueCard } from '#lib/store/index.ts';
import { ToolError } from './registry';
import { parseShowArgs, SHOW_ISSUE_DEFINITION, showIssueTool } from './show-issue';

const card = (state: IssueCard['state'] = 'open'): IssueCard => ({
	conversationId: 'c',
	id: 'I1',
	repo: 'a/b',
	number: 7,
	url: 'https://github.com/a/b/issues/7',
	title: 'Seven',
	body: '',
	labels: [],
	state,
	origin: 'read',
	assignees: [],
	atMs: 0
});

describe('show_issue', () => {
	it('has a strict schema asking for the repo and the number only', () => {
		expect(SHOW_ISSUE_DEFINITION).toMatchObject({
			strict: true,
			parameters: {
				required: ['repo', 'number'],
				additionalProperties: false,
				properties: { number: { type: 'integer' } }
			}
		});
	});

	it('accepts only the project repos and a positive whole number', () => {
		const repos = ['Acme/Beta', 'acme/docs'];
		expect(parseShowArgs({ repo: 'acme/beta', number: 3 }, repos)).toEqual({
			repo: 'Acme/Beta',
			number: 3
		});
		expect(parseShowArgs({ repo: '', number: '#4' }, ['only/one'])).toEqual({
			repo: 'only/one',
			number: 4
		});
		expect(() => parseShowArgs({ repo: 'evil/repo', number: 1 }, repos)).toThrow(
			'Use one of: Acme/Beta, acme/docs'
		);
		for (const number of [0, -1, 1.5, 'x', null]) {
			expect(() => parseShowArgs({ repo: 'acme/docs', number }, repos)).toThrow(ToolError);
		}
	});

	it('shows the issue the page read and says what to do next', async () => {
		const tool = showIssueTool({
			repos: ['a/b'],
			show: (repo, n) =>
				repo === 'a/b' && n === 7 ? { card: card('closed'), added: true } : undefined
		});
		const args = { repo: 'a/b', number: 7 };
		expect(tool.label(args)).toBe('Showing issue #7…');
		expect(tool.doneLabel?.(args, {})).toBe('Showed issue #7');
		expect(tool.label({ repo: 'a/b', number: '#7' })).toBe('Showing issue #7…');
		expect(await tool.run(args)).toMatchObject({
			shown: { repo: 'a/b', number: 7, title: 'Seven', state: 'closed' },
			next: expect.stringContaining('on screen as a card') as string
		});
		expect(tool.spec.usesRepos).toBe(true);
	});

	it('says so when the issue is already on screen', async () => {
		const tool = showIssueTool({ repos: ['a/b'], show: () => ({ card: card(), added: false }) });
		expect(await tool.run({ repo: 'a/b', number: 7 })).toMatchObject({
			next: expect.stringContaining('already on screen') as string
		});
	});

	it('asks the model to read the issue first', () => {
		const tool = showIssueTool({ repos: ['a/b'], show: () => undefined });
		expect(() => tool.run({ repo: 'a/b', number: 7 })).toThrow('issue_read');
	});
});
