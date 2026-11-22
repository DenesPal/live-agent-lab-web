import { describe, expect, it } from 'vitest';
import type { IssueDraft } from '#lib/store/index.ts';
import { DRAFT_ISSUES_DEFINITION, draftIssuesTool, parseDraftArgs } from './draft-issues';
import { ToolError } from './registry';

describe('draft_issues', () => {
	it('has a strict schema with every property required', () => {
		expect(DRAFT_ISSUES_DEFINITION).toMatchObject({
			strict: true,
			parameters: {
				required: ['repo', 'issues'],
				additionalProperties: false,
				properties: {
					issues: { items: { required: ['title', 'body', 'labels'], additionalProperties: false } }
				}
			}
		});
	});

	it('accepts only the project repos and issues with titles', () => {
		const repos = ['Acme/Beta', 'acme/docs'];
		expect(
			parseDraftArgs(
				{ repo: 'acme/beta', issues: [{ title: 'A', body: 'b', labels: ['x', 1] }] },
				repos
			)
		).toEqual({ repo: 'Acme/Beta', issues: [{ title: 'A', body: 'b', labels: ['x'] }] });
		expect(() => parseDraftArgs({ repo: 'evil/repo', issues: [{ title: 'A' }] }, repos)).toThrow(
			'Use one of: Acme/Beta, acme/docs'
		);
		expect(() => parseDraftArgs({ repo: 'acme/docs', issues: [{ title: ' ' }] }, repos)).toThrow(
			ToolError
		);
		expect(parseDraftArgs({ repo: '', issues: [{ title: 'A' }] }, ['only/one']).repo).toBe(
			'only/one'
		);
	});

	it('adds the drafts and tells the model what to do next', async () => {
		const added: string[] = [];
		const tool = draftIssuesTool({
			repos: ['a/b'],
			canCreate: true,
			add: (repo, issues) =>
				issues.map((i, n): IssueDraft => {
					added.push(i.title);
					return {
						conversationId: 'c',
						id: `D${n + 1}`,
						repo,
						title: i.title,
						body: i.body,
						labels: i.labels,
						status: 'draft',
						atMs: 0
					};
				})
		});
		const args = { repo: 'a/b', issues: [{ title: 'One', body: '', labels: [] }] };
		expect(tool.label(args)).toBe('Drafting 1 issue…');
		const result = (await tool.run(args)) as { drafts: unknown[]; next: string };
		expect(result.drafts).toEqual([{ id: 'D1', repo: 'a/b', title: 'One' }]);
		expect(result.next).toContain('after the user agrees');
		expect(added).toEqual(['One']);
		expect(tool.spec.usesRepos).toBe(true);
	});

	it('never offers to create issues without GitHub access', async () => {
		const tool = draftIssuesTool({ repos: ['a/b'], canCreate: false, add: () => [] });
		const args = { repo: 'a/b', issues: [{ title: 'One', body: '', labels: [] }] };
		const result = (await tool.run(args)) as { next: string };
		expect(result.next).toContain('for the user to copy');
		expect(result.next).not.toContain('after the user agrees');
		expect(tool.spec.voiceHint).toContain('cannot create issues');
		expect(tool.spec.backendHint).not.toContain('GitHub tool');
	});
});
