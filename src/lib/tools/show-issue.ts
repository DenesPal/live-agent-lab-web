// show_issue (#81): puts one existing GitHub issue on screen as a card. The
// card's content is what the page saw `issue_read` return, never text the
// model passes in, so it shows the real issue.
import { SHOW_ISSUE } from '#lib/prompts/tools.ts';
import type { IssueCard, JsonValue } from '#lib/store/index.ts';
import { ToolError, type FunctionTool } from './registry';

export const SHOW_ISSUE_DEFINITION = {
	type: 'function',
	name: 'show_issue',
	description: SHOW_ISSUE.description,
	parameters: {
		type: 'object',
		properties: {
			repo: { type: 'string', description: SHOW_ISSUE.repoDescription },
			number: { type: 'integer', description: SHOW_ISSUE.numberDescription }
		},
		required: ['repo', 'number'],
		additionalProperties: false
	},
	strict: true
};

const isObject = (v: unknown): v is Record<string, unknown> =>
	v !== null && typeof v === 'object' && !Array.isArray(v);

/** A positive whole number, given as a number or as text such as "12" or "#12". */
function numberOf(v: unknown): number | undefined {
	const n = typeof v === 'string' && /^#?\d+$/.test(v) ? Number(v.replace('#', '')) : v;
	return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : undefined;
}

export function parseShowArgs(
	args: JsonValue,
	repos: readonly string[]
): { repo: string; number: number } {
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
	const number = numberOf(a.number);
	if (number === undefined)
		throw new ToolError('The issue number must be a positive whole number.');
	return { repo, number };
}

export function showIssueTool(deps: {
	repos: readonly string[];
	show(repo: string, number: number): { card: IssueCard; added: boolean } | undefined;
}): FunctionTool {
	const label = (args: JsonValue) => {
		const n = isObject(args) ? numberOf(args.number) : undefined;
		return n === undefined ? 'an issue' : `issue #${n}`;
	};
	return {
		name: 'show_issue',
		spec: {
			definition: SHOW_ISSUE_DEFINITION,
			voiceHint: SHOW_ISSUE.voiceHint,
			backendHint: SHOW_ISSUE.backendHint,
			usesRepos: true
		},
		label: (args) => `Showing ${label(args)}…`,
		doneLabel: (args) => `Showed ${label(args)}`,
		run(args) {
			const { repo, number } = parseShowArgs(args, deps.repos);
			const shown = deps.show(repo, number);
			if (!shown) throw new ToolError(SHOW_ISSUE.notRead);
			return Promise.resolve({
				shown: { repo, number, title: shown.card.title, state: shown.card.state },
				next: shown.added ? SHOW_ISSUE.result : SHOW_ISSUE.alreadyShown
			});
		}
	};
}
