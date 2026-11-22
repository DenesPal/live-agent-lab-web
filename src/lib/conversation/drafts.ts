// Issue drafts of one conversation (#17): added by the draft_issues tool,
// shown as cards, and marked created when the model creates a matching issue
// through the GitHub MCP tool.
import type { BackendEnvelope, JsonObject } from '#lib/live/index.ts';
import type { IssueDraft } from '#lib/store/index.ts';

export interface DraftInput {
	title: string;
	body: string;
	labels: string[];
}

export interface DraftBookDeps {
	conversationId: string;
	sinceStart(): number;
	save(draft: IssueDraft): Promise<void>;
	onChange(): void;
	warn?(message: string): void;
}

/** GitHub MCP tools that create issues (current and older server versions). */
const CREATE_TOOLS = new Set(['issue_write', 'create_issue']);

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const sameText = (a: string, b: string) =>
	a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();

/** Number and web link of a created issue, from the MCP call's output. */
export function createdIssue(
	output: unknown,
	repo: string
): { number?: number; url?: string } | undefined {
	const text = typeof output === 'string' ? output : JSON.stringify(output ?? '');
	let number: number | undefined;
	let url: string | undefined;
	try {
		const json = JSON.parse(text) as { number?: unknown; html_url?: unknown; url?: unknown };
		if (typeof json.number === 'number') number = json.number;
		url = str(json.html_url) ?? str(json.url);
	} catch {
		// not JSON: look for a link below
	}
	const link =
		/https:\/\/(?:api\.)?github\.com\/(?:repos\/)?([\w.-]+)\/([\w.-]+)\/issues\/(\d+)/.exec(
			url ?? text
		);
	if (link) {
		number ??= Number(link[3]);
		url = `https://github.com/${link[1]}/${link[2]}/issues/${link[3]}`;
	} else if (url?.includes('api.github.com')) {
		url = undefined;
	}
	if (number === undefined && !url) return undefined;
	return {
		number,
		url: url ?? (number ? `https://github.com/${repo}/issues/${number}` : undefined)
	};
}

export class DraftBook {
	private drafts: IssueDraft[] = [];
	private saving = Promise.resolve();

	constructor(private readonly deps: DraftBookDeps) {}

	list(): IssueDraft[] {
		return [...this.drafts];
	}

	add(repo: string, issues: readonly DraftInput[]): IssueDraft[] {
		const atMs = this.deps.sinceStart();
		const added = issues.map((issue, i): IssueDraft => ({
			conversationId: this.deps.conversationId,
			id: `D${this.drafts.length + i + 1}`,
			repo,
			title: issue.title.trim(),
			body: issue.body.trim(),
			labels: issue.labels.map((l) => l.trim()).filter(Boolean),
			status: 'draft',
			atMs
		}));
		this.drafts = [...this.drafts, ...added];
		for (const d of added) this.persist(d);
		this.deps.onChange();
		return added;
	}

	/** Watches finished MCP calls for an issue created from a draft (matched by repo and title). */
	observe(envelope: BackendEnvelope): void {
		const item = envelope.item;
		if (envelope.eventType !== 'response.output_item.done' || item?.type !== 'mcp_call') return;
		if (!CREATE_TOOLS.has(str(item.name) ?? '') || (item.error ?? null) !== null) return;
		let args: JsonObject = {};
		try {
			const parsed: unknown = JSON.parse(str(item.arguments) ?? '{}');
			if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
				args = parsed as JsonObject;
		} catch {
			return;
		}
		const method = str(args.method);
		if (method && method !== 'create') return;
		const title = str(args.title);
		if (!title) return;
		const owner = str(args.owner);
		const name = str(args.repo);
		const repo = owner && name ? `${owner}/${name}` : undefined;
		const draft = this.drafts.find(
			(d) =>
				d.status === 'draft' &&
				sameText(d.title, title) &&
				(repo === undefined || sameText(d.repo, repo))
		);
		if (!draft) return;
		const issue = createdIssue(item.output, draft.repo);
		this.update({ ...draft, status: 'created', ...issue });
	}

	private update(next: IssueDraft) {
		this.drafts = this.drafts.map((d) => (d.id === next.id ? next : d));
		this.persist(next);
		this.deps.onChange();
	}

	private persist(draft: IssueDraft) {
		this.saving = this.saving
			.then(() => this.deps.save(draft))
			.catch((e: unknown) => this.deps.warn?.(`could not save draft: ${String(e)}`));
	}

	/** Waits for pending writes. */
	async flush(): Promise<void> {
		await this.saving;
	}
}
