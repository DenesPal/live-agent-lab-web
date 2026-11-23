// Issue drafts of one conversation (#17): added by the draft_issues tool,
// shown as cards, and marked created when the model creates a matching issue
// through the GitHub MCP tool.
import type { BackendEnvelope, JsonObject } from '#lib/live/index.ts';
import type { IssueDraft } from '#lib/store/index.ts';
import { GITHUB_SERVER_LABEL } from '#lib/tools/github.ts';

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

/** A GitHub issue link (web or API form); the stored link is rebuilt from its parts. */
const ISSUE_LINK =
	/https:\/\/(?:api\.)?github\.com\/(?:repos\/)?([\w.-]+)\/([\w.-]+)\/issues\/(\d+)/;

/**
 * Number and web link of a created issue, from the MCP call's output. The link
 * is always rebuilt as https://github.com/owner/name/issues/N, so nothing the
 * output says ends up in an href as is.
 */
export function createdIssue(
	output: unknown,
	repo: string
): { number?: number; url?: string } | undefined {
	const text = typeof output === 'string' ? output : JSON.stringify(output ?? '');
	let number: number | undefined;
	// Where to look for the link: the URL fields of a JSON reply, otherwise the text.
	let places = [text];
	try {
		const json: unknown = JSON.parse(text);
		if (typeof json === 'string') places = [json];
		else if (json && typeof json === 'object' && !Array.isArray(json)) {
			const o = json as { number?: unknown; html_url?: unknown; url?: unknown };
			if (typeof o.number === 'number' && Number.isInteger(o.number) && o.number > 0)
				number = o.number;
			places = [str(o.html_url), str(o.url)].filter((u): u is string => u !== undefined);
		}
	} catch {
		// not JSON: look for a link in the text
	}
	for (const place of places) {
		const link = ISSUE_LINK.exec(place);
		if (!link || (number !== undefined && Number(link[3]) !== number)) continue;
		return {
			number: Number(link[3]),
			url: `https://github.com/${link[1]}/${link[2]}/issues/${link[3]}`
		};
	}
	if (number === undefined) return undefined;
	return { number, url: `https://github.com/${repo}/issues/${number}` };
}

export class DraftBook {
	private drafts: IssueDraft[] = [];
	/** Which add() call each draft came from, so a revised list wins over an older one. */
	private batchOf = new Map<string, number>();
	private batches = 0;
	private saving = Promise.resolve();
	/** Ids of the create calls that turned a draft into a created issue, so a repeat is still theirs. */
	private readonly handled = new Set<string>();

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
		this.batches++;
		for (const d of added) this.batchOf.set(d.id, this.batches);
		this.drafts = [...this.drafts, ...added];
		for (const d of added) this.persist(d);
		this.deps.onChange();
		return added;
	}

	/**
	 * Watches finished GitHub MCP calls for an issue created from a draft,
	 * matched by repo and title. When the model drafted a revised list, the
	 * newest draft with that title wins; within one list, the first. Returns
	 * whether a draft became "created", so the caller knows the issue has a card.
	 */
	observe(envelope: BackendEnvelope): boolean {
		const item = envelope.item;
		if (envelope.eventType !== 'response.output_item.done' || item?.type !== 'mcp_call')
			return false;
		if (str(item.server_label) !== GITHUB_SERVER_LABEL) return false;
		if (!CREATE_TOOLS.has(str(item.name) ?? '') || (item.error ?? null) !== null) return false;
		// The same call delivered again: it already turned a draft into a created issue.
		const callId = str(item.id);
		if (callId !== undefined && this.handled.has(callId)) return true;
		let args: JsonObject = {};
		try {
			const parsed: unknown = JSON.parse(str(item.arguments) ?? '{}');
			if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
				args = parsed as JsonObject;
		} catch {
			return false;
		}
		const method = str(args.method);
		if (method && method !== 'create') return false;
		const title = str(args.title);
		if (!title) return false;
		const owner = str(args.owner);
		const name = str(args.repo);
		const repo = owner && name ? `${owner}/${name}` : undefined;
		const matches = this.drafts.filter(
			(d) =>
				d.status === 'draft' &&
				sameText(d.title, title) &&
				(repo === undefined || sameText(d.repo, repo))
		);
		const batch = (d: IssueDraft) => this.batchOf.get(d.id) ?? 0;
		const newest = Math.max(...matches.map(batch));
		const draft = matches.find((d) => batch(d) === newest);
		if (!draft) return false;
		const issue = createdIssue(item.output, draft.repo);
		this.update({ ...draft, status: 'created', ...issue });
		if (callId !== undefined) this.handled.add(callId);
		return true;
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
