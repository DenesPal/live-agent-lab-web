// Pure memory helpers (docs/architecture.md §6).
import type { Memory, MemoryScope } from '#lib/store/index.ts';

/** Startup budget for global + project memory together, in tokens. */
export const MEMORY_TOKEN_BUDGET = 4000;

/** Rough token estimate (about 4 characters per token for English; fine for a warning). */
export function estimateTokens(text: string): number {
	return text.trim() ? Math.ceil(text.length / 4) : 0;
}

/** Whether these documents together pass the startup budget. */
export function overBudget(...bodies: string[]): boolean {
	return bodies.reduce((n, b) => n + estimateTokens(b), 0) > MEMORY_TOKEN_BUDGET;
}

/** Adds one note as a markdown bullet at the end of a memory document. */
export function appendNote(body: string, note: string): string {
	const line = note.trim().replace(/\s*\n\s*/g, ' ');
	if (!line) return body;
	const bullet = line.startsWith('- ') ? line : `- ${line}`;
	const base = body.replace(/\s+$/, '');
	return base ? `${base}\n${bullet}\n` : `${bullet}\n`;
}

export function memoryWith(scope: MemoryScope, body: string, now: number): Memory {
	return { scope, body, updatedAt: now };
}

/** One change to a document: lines `start..end` of the base replaced by `lines`. */
interface Hunk {
	start: number;
	end: number;
	lines: string[];
}

/** Above this many diff cells (lines × lines), merging falls back to appending. */
const MAX_DIFF_CELLS = 4_000_000;

const docLines = (text: string): string[] => {
	const out = text.split('\n').map((l) => l.trimEnd());
	while (out.length > 0 && out[out.length - 1] === '') out.pop();
	return out;
};

/** The changes that turn `base` into `other` (a line diff), or undefined if too large. */
function diffLines(base: readonly string[], other: readonly string[]): Hunk[] | undefined {
	let pre = 0;
	while (pre < base.length && pre < other.length && base[pre] === other[pre]) pre++;
	let suf = 0;
	while (
		suf < base.length - pre &&
		suf < other.length - pre &&
		base[base.length - 1 - suf] === other[other.length - 1 - suf]
	)
		suf++;
	const a = base.slice(pre, base.length - suf);
	const b = other.slice(pre, other.length - suf);
	if (a.length * b.length > MAX_DIFF_CELLS) return undefined;
	// lcs[i * w + j]: longest common subsequence of a[i..] and b[j..].
	const w = b.length + 1;
	const lcs = new Uint32Array((a.length + 1) * w);
	for (let i = a.length - 1; i >= 0; i--) {
		for (let j = b.length - 1; j >= 0; j--) {
			lcs[i * w + j] =
				a[i] === b[j]
					? lcs[(i + 1) * w + j + 1] + 1
					: Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
		}
	}
	const hunks: Hunk[] = [];
	let open: Hunk | undefined;
	let i = 0;
	let j = 0;
	while (i < a.length || j < b.length) {
		if (i < a.length && j < b.length && a[i] === b[j]) {
			open = undefined;
			i++;
			j++;
			continue;
		}
		if (!open) {
			open = { start: pre + i, end: pre + i, lines: [] };
			hunks.push(open);
		}
		if (j < b.length && (i === a.length || lcs[i * w + j + 1] >= lcs[(i + 1) * w + j])) {
			open.lines.push(b[j]);
			j++;
		} else {
			i++;
			open.end = pre + i;
		}
	}
	return hunks;
}

const finish = (out: readonly string[]): string => {
	const text = docLines(out.join('\n')).join('\n');
	return text ? `${text}\n` : '';
};

const counts = (lines: readonly string[]) => {
	const m = new Map<string, number>();
	for (const l of lines) m.set(l, (m.get(l) ?? 0) + 1);
	return m;
};

const words = (line: string) => new Set(line.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);

/** Word overlap (Jaccard) of two lines, 0 to 1. Blank or punctuation-only lines score 0. */
function similarity(a: string, b: string): number {
	const x = words(a);
	const y = words(b);
	if (x.size === 0 || y.size === 0) return 0;
	let both = 0;
	for (const w of x) if (y.has(w)) both++;
	return both / (x.size + y.size - both);
}

/** Lines at least this similar are taken as two wordings of one line. */
const SAME_LINE = 0.5;

/**
 * Three-way merge of a memory document (#34). The stop hook rewrote `base`
 * into `proposed` while another writer (the memory view, a late
 * `save_memory`) turned `base` into `current`.
 *
 * - Nothing the other writer did is undone: its edits, deletions, moves and
 *   additions all stay.
 * - Where the rewrite changed lines nobody else touched, its change applies.
 * - Where both changed the same stretch of lines, the other writer's version
 *   of that stretch stays and none of the rewrite's deletions there apply.
 *   Each new line of the rewrite there is matched by wording: a rewording of
 *   a line changed meanwhile is dropped (that change wins), a rewording of an
 *   untouched line replaces it, and anything else is added after the stretch.
 * - A line moved by the rewrite appears once, and not at all if it was
 *   edited or deleted meanwhile. A line both added appears once.
 *
 * Lines are compared exactly, so a line the rewrite both moved and reworded
 * counts as a new line: if it was edited or deleted meanwhile, the rewrite's
 * wording can still appear elsewhere. Nothing is lost; at worst a fact shows
 * up twice.
 */
export function mergeMemory(base: string, current: string, proposed: string): string {
	const b = docLines(base);
	const c = docLines(current);
	const p = docLines(proposed);

	const ours = diffLines(b, c);
	const theirs = diffLines(b, p);
	if (!ours || !theirs) {
		// Too large to diff: keep the current document and append the rewrite's new lines.
		const known = new Set([...b, ...c]);
		return finish([...c, ...p.filter((l) => l.trim() && !known.has(l))]);
	}

	const touched = (i: number) => ours.some((o) => o.start <= i && i < o.end);
	// An addition inside a range changed meanwhile goes after that range.
	const after = (at: number) => ours.find((o) => o.start < at && at < o.end)?.end ?? at;

	const kept: Hunk[] = [];
	for (const h of theirs) {
		const overlapping = ours.filter((o) => o.start < h.end && h.start < o.end);
		if (h.start === h.end) {
			const at = after(h.start);
			// Both added the very same lines at this spot: keep them once.
			const same = ours.some(
				(o) => o.start === at && o.end === at && o.lines.join('\n') === h.lines.join('\n')
			);
			if (!same) kept.push({ start: at, end: at, lines: h.lines });
			continue;
		}
		if (overlapping.length === 0) {
			kept.push(h);
			continue;
		}
		// Both changed this stretch: keep the other writer's version, take the rewrite's lines one by one.
		const theirLines = overlapping.flatMap((o) => o.lines);
		const free = new Set<number>();
		for (let i = h.start; i < h.end; i++) free.add(i);
		const added: string[] = [];
		for (const line of h.lines) {
			const same = theirLines.indexOf(line);
			if (same >= 0) {
				theirLines.splice(same, 1); // the same change on both sides
				continue;
			}
			let best = -1;
			let score = SAME_LINE;
			for (const i of free) {
				const s = similarity(line, b[i]);
				if (s >= score && (best < 0 || s > score)) {
					best = i;
					score = s;
				}
			}
			if (best < 0) added.push(line);
			else {
				free.delete(best);
				if (!touched(best)) kept.push({ start: best, end: best + 1, lines: [line] });
			}
		}
		if (added.length > 0) {
			const at = after(h.end);
			kept.push({ start: at, end: at, lines: added });
		}
	}

	// At one position: additions before a replaced range, the rewrite's before the other writer's.
	const order = (h: Hunk, side: number) => [h.start, h.start === h.end ? 0 : 1, side];
	const all = [
		...kept.map((h) => ({ h, rewrite: true, key: order(h, 0) })),
		...ours.map((h) => ({ h, rewrite: false, key: order(h, 1) }))
	].sort((x, y) => x.key[0] - y.key[0] || x.key[1] - y.key[1] || x.key[2] - y.key[2]);

	const out: { text: string; rewrite: boolean }[] = [];
	const keep = (lines: readonly string[], rewrite: boolean) => {
		for (const text of lines) out.push({ text, rewrite });
	};
	let pos = 0;
	for (const { h, rewrite } of all) {
		keep(b.slice(pos, h.start), false);
		keep(h.lines, rewrite);
		pos = Math.max(pos, h.end);
	}
	keep(b.slice(pos), false);

	// A move is a deletion plus an addition, and only one half may have
	// applied. Each line may appear as often as both sides' changes to its
	// count allow (copies both added count once); extra copies the rewrite
	// put in are dropped. Blank lines are left alone.
	const nb = counts(b);
	const nc = counts(c);
	const np = counts(p);
	const extra = new Map<string, number>();
	for (const [text, n] of counts(out.map((o) => o.text))) {
		if (!text.trim()) continue;
		const before = nb.get(text) ?? 0;
		const dc = (nc.get(text) ?? 0) - before;
		const dp = (np.get(text) ?? 0) - before;
		const target = Math.max(0, before + dc + dp - (dc > 0 && dp > 0 ? Math.min(dc, dp) : 0));
		if (n > target) extra.set(text, n - target);
	}
	const drop = new Set<number>();
	for (let i = out.length - 1; i >= 0; i--) {
		const left = extra.get(out[i].text) ?? 0;
		if (left > 0 && out[i].rewrite) {
			drop.add(i);
			extra.set(out[i].text, left - 1);
		}
	}
	return finish(out.filter((_, i) => !drop.has(i)).map((o) => o.text));
}
