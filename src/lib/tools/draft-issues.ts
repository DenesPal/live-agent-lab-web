// draft_issues (#17): proposed issues become cards in the transcript before
// anything is created on GitHub.
import type { DraftInput } from '#lib/conversation/drafts.ts';
import { DRAFT_ISSUES } from '#lib/prompts/tools.ts';
import type { IssueDraft, JsonValue } from '#lib/store/index.ts';
import { ToolError, type FunctionTool } from './registry';

export const DRAFT_ISSUES_DEFINITION = {
	type: 'function',
	name: 'draft_issues',
	description: DRAFT_ISSUES.description,
	parameters: {
		type: 'object',
		properties: {
			repo: { type: 'string', description: DRAFT_ISSUES.repoDescription },
			issues: {
				type: 'array',
				items: {
					type: 'object',
					properties: {
						title: { type: 'string', description: DRAFT_ISSUES.titleDescription },
						body: { type: 'string', description: DRAFT_ISSUES.bodyDescription },
						labels: {
							type: 'array',
							items: { type: 'string' },
							description: DRAFT_ISSUES.labelsDescription
						}
					},
					required: ['title', 'body', 'labels'],
					additionalProperties: false
				}
			}
		},
		required: ['repo', 'issues'],
		additionalProperties: false
	},
	strict: true
};

const isObject = (v: unknown): v is Record<string, unknown> =>
	v !== null && typeof v === 'object' && !Array.isArray(v);

export function parseDraftArgs(
	args: JsonValue,
	repos: readonly string[]
): { repo: string; issues: DraftInput[] } {
	const a = isObject(args) ? args : {};
	const asked = typeof a.repo === 'string' ? a.repo.trim() : '';
	const repo =
		repos.find((r) => r.toLowerCase() === asked.toLowerCase()) ??
		(asked === '' && repos.length === 1 ? repos[0] : undefined);
	if (!repo) {
		throw new ToolError(
			`Unknown repository "${asked}". Use one of: ${repos.join(', ') || '(none configured)'}.`
		);
	}
	const raw: unknown[] = Array.isArray(a.issues) ? a.issues : [];
	const issues: DraftInput[] = [];
	for (const i of raw) {
		if (!isObject(i)) continue;
		const labels: unknown[] = Array.isArray(i.labels) ? i.labels : [];
		issues.push({
			title: typeof i.title === 'string' ? i.title : '',
			body: typeof i.body === 'string' ? i.body : '',
			labels: labels.filter((l): l is string => typeof l === 'string')
		});
	}
	const usable = issues.filter((i) => i.title.trim());
	if (usable.length === 0) throw new ToolError('No issues to draft: every issue needs a title.');
	return { repo, issues: usable };
}

export function draftIssuesTool(deps: {
	repos: readonly string[];
	/** Whether the GitHub tool is in the session; without it the prompts never offer to create. */
	canCreate: boolean;
	add(repo: string, issues: DraftInput[]): IssueDraft[];
}): FunctionTool {
	const texts = deps.canCreate ? DRAFT_ISSUES : DRAFT_ISSUES.draftOnly;
	const count = (args: JsonValue) => {
		const issues = isObject(args) && Array.isArray(args.issues) ? args.issues.length : 0;
		return issues === 1 ? '1 issue' : `${issues} issues`;
	};
	return {
		name: 'draft_issues',
		spec: {
			definition: DRAFT_ISSUES_DEFINITION,
			voiceHint: texts.voiceHint,
			backendHint: texts.backendHint,
			usesRepos: true
		},
		label: (args) => `Drafting ${count(args)}…`,
		doneLabel: (args) => `Drafted ${count(args)}`,
		run(args) {
			const { repo, issues } = parseDraftArgs(args, deps.repos);
			const drafts = deps.add(repo, issues);
			return Promise.resolve({
				drafts: drafts.map((d) => ({ id: d.id, repo: d.repo, title: d.title })),
				next: texts.result
			});
		}
	};
}
