// Issue cards of one conversation (#81): a card for an existing GitHub issue the
// model read and was asked to show (`show_issue`), and for an issue it created
// without a draft. A card holds what GitHub said, never text the model wrote
// for it: the content comes from the finished `issue_read` or `issue_write`
// call, which the page sees as an `mcp_call` item.
import type { BackendEnvelope, JsonObject } from '#lib/live/index.ts';
import { redactText } from '#lib/redact.ts';
import type { IssueCard } from '#lib/store/index.ts';
import { GITHUB_SERVER_LABEL } from '#lib/tools/github.ts';
import { createdIssue } from './drafts';

export interface IssueBookDeps {
	conversationId: string;
	sinceStart(): number;
	save(card: IssueCard): Promise<void>;
	onChange(): void;
	warn?(message: string): void;
}

/** What GitHub said about one issue, before it becomes a card. */
interface IssueContent {
	title: string;
	body: string;
	labels: string[];
	state: 'open' | 'closed';
	author?: string;
	assignees: string[];
}

const GITHUB_NAME = /^[\w.-]+$/;
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const isObject = (v: unknown): v is Record<string, unknown> =>
	v !== null && typeof v === 'object' && !Array.isArray(v);
const keyOf = (repo: string, number: number) => `${repo.toLowerCase()}#${number}`;

/** Names from a list of strings or of objects with a field (`name` of a label, `login` of a user). */
function names(list: unknown, field: string): string[] {
	if (!Array.isArray(list)) return [];
	return list
		.map((x): unknown => (isObject(x) ? x[field] : x))
		.filter((x): x is string => typeof x === 'string' && x.trim() !== '')
		.map((x) => redactText(x.trim()));
}

/**
 * The JSON value of an MCP call's output: the text itself, or a list of
 * `{ type: 'text', text }` content blocks. Undefined when it isn't JSON.
 */
function outputJson(output: unknown): unknown {
	let value = output;
	for (let depth = 0; depth < 3; depth++) {
		if (typeof value === 'string') {
			try {
				value = JSON.parse(value);
			} catch {
				return undefined;
			}
		} else if (Array.isArray(value)) {
			const texts = value
				.map((b): unknown => (isObject(b) && b.type === 'text' ? b.text : undefined))
				.filter((t): t is string => typeof t === 'string');
			if (texts.length === 0) return undefined;
			value = texts.join('\n');
		} else {
			return value;
		}
	}
	// The last parse can have produced the object; only an unfinished string or list is a failure.
	return typeof value === 'string' || Array.isArray(value) ? undefined : value;
}

/**
 * The issue in the reply of `issue_read` (method `get`): title, body, state,
 * labels, author and assignees. Undefined when the reply isn't an issue.
 */
export function issueFromOutput(output: unknown): (IssueContent & { number?: number }) | undefined {
	const json = outputJson(output);
	if (!isObject(json)) return undefined;
	const title = str(json.title);
	const state = str(json.state)?.toLowerCase();
	if (!title?.trim() || (state !== 'open' && state !== 'closed')) return undefined;
	const login = isObject(json.user) ? str(json.user.login) : str(json.user);
	const author = login && redactText(login);
	const number = json.number;
	return {
		title: redactText(title.trim()),
		body: redactText(str(json.body) ?? ''),
		labels: names(json.labels, 'name'),
		state,
		...(author && { author }),
		assignees: names(json.assignees, 'login'),
		...(typeof number === 'number' && Number.isInteger(number) && number > 0 && { number })
	};
}

/** Same issue as shown: the author never changes, and a created card doesn't know it. */
const sameContent = (a: IssueContent, b: IssueContent) =>
	a.title === b.title &&
	a.body === b.body &&
	a.state === b.state &&
	a.labels.join('\n') === b.labels.join('\n') &&
	a.assignees.join('\n') === b.assignees.join('\n');

/** Positive integer from a tool argument. */
function issueNumber(v: unknown): number | undefined {
	const n = typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v;
	return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : undefined;
}

export class IssueBook {
	private cards: IssueCard[] = [];
	/** The latest `issue_read` result per issue, for `show_issue` to turn into a card. */
	private readonly read = new Map<string, IssueContent>();
	private saving = Promise.resolve();

	constructor(private readonly deps: IssueBookDeps) {}

	list(): IssueCard[] {
		return [...this.cards];
	}

	/**
	 * Watches finished GitHub MCP calls: `issue_read` (method `get`) results are
	 * remembered for `show`, and a created issue gets its card at once. A call
	 * that has a draft card is the draft book's: don't pass it here.
	 */
	observe(envelope: BackendEnvelope): void {
		const item = envelope.item;
		if (envelope.eventType !== 'response.output_item.done' || item?.type !== 'mcp_call') return;
		if (str(item.server_label) !== GITHUB_SERVER_LABEL || (item.error ?? null) !== null) return;
		const args = parseArgs(item.arguments);
		const owner = str(args.owner);
		const name = str(args.repo);
		if (!owner || !name || !GITHUB_NAME.test(owner) || !GITHUB_NAME.test(name)) return;
		const repo = `${owner}/${name}`;
		switch (str(item.name)) {
			case 'issue_read': {
				if (str(args.method) !== 'get') return;
				const number = issueNumber(args.issue_number);
				const content = issueFromOutput(item.output);
				// The reply must be about the issue asked for.
				if (number === undefined || !content) return;
				if (content.number !== undefined && content.number !== number) return;
				this.read.set(keyOf(repo, number), content);
				return;
			}
			case 'issue_write':
			case 'create_issue': {
				if (str(args.method) === 'update') {
					// What was read is out of date now: showing it needs a fresh read.
					const number = issueNumber(args.issue_number);
					if (number !== undefined) this.read.delete(keyOf(repo, number));
					return;
				}
				if (str(args.method) !== undefined && args.method !== 'create') return;
				this.created(repo, args, item.output);
				return;
			}
		}
	}

	private created(repo: string, args: JsonObject, output: unknown) {
		const title = str(args.title)?.trim();
		const number = createdIssue(output, repo)?.number;
		if (!title || number === undefined) return;
		// The same call delivered twice.
		if (this.cards.some((c) => c.repo.toLowerCase() === repo.toLowerCase() && c.number === number))
			return;
		this.add(repo, number, 'created', {
			title: redactText(title),
			body: redactText(str(args.body) ?? ''),
			labels: names(args.labels, 'name'),
			state: 'open',
			assignees: names(args.assignees, 'login')
		});
	}

	/**
	 * Puts the issue on screen, from what `issue_read` returned in this
	 * conversation. Undefined when it wasn't read; `added: false` when the same
	 * content is already shown.
	 */
	show(repo: string, number: number): { card: IssueCard; added: boolean } | undefined {
		const content = this.read.get(keyOf(repo, number));
		if (!content) return undefined;
		const shown = this.cards.findLast(
			(c) => c.repo.toLowerCase() === repo.toLowerCase() && c.number === number
		);
		if (shown && sameContent(shown, content)) return { card: shown, added: false };
		return { card: this.add(repo, number, 'read', content), added: true };
	}

	private add(
		repo: string,
		number: number,
		origin: IssueCard['origin'],
		c: IssueContent
	): IssueCard {
		const card: IssueCard = {
			conversationId: this.deps.conversationId,
			id: `I${this.cards.length + 1}`,
			repo,
			number,
			url: `https://github.com/${repo}/issues/${number}`,
			origin,
			atMs: this.deps.sinceStart(),
			...c
		};
		this.cards = [...this.cards, card];
		this.saving = this.saving
			.then(() => this.deps.save(card))
			.catch((e: unknown) => this.deps.warn?.(`could not save issue card: ${String(e)}`));
		this.deps.onChange();
		return card;
	}

	/** Waits for pending writes. */
	async flush(): Promise<void> {
		await this.saving;
	}
}

function parseArgs(raw: unknown): JsonObject {
	try {
		const parsed: unknown = JSON.parse(str(raw) ?? '{}');
		return isObject(parsed) ? (parsed as JsonObject) : {};
	} catch {
		return {};
	}
}
