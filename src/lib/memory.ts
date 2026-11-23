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

/** Splits each changed range into one-line replacements, then the lines added or removed beyond them. */
function lineByLine(hunks: readonly Hunk[]): Hunk[] {
	const out: Hunk[] = [];
	for (const h of hunks) {
		const n = h.end - h.start;
		const k = Math.min(n, h.lines.length);
		for (let i = 0; i < k; i++)
			out.push({ start: h.start + i, end: h.start + i + 1, lines: [h.lines[i]] });
		for (let i = k; i < n; i++) out.push({ start: h.start + i, end: h.start + i + 1, lines: [] });
		if (h.lines.length > k) out.push({ start: h.end, end: h.end, lines: h.lines.slice(k) });
	}
	return out;
}

const counts = (lines: readonly string[]) => {
	const m = new Map<string, number>();
	for (const l of lines) m.set(l, (m.get(l) ?? 0) + 1);
	return m;
};

/**
 * Three-way merge of a memory document (#34). The stop hook rewrote `base`
 * into `proposed` while another writer (the memory view, a late
 * `save_memory`) turned `base` into `current`.
 *
 * - The other writer's changes stay: its edits, deletions and additions.
 * - The rewrite's changes apply line by line where they touch lines nobody
 *   else changed. Where both changed the same line, the change made
 *   meanwhile wins (the rewrite's version of it is dropped).
 * - Lines the rewrite added beyond the lines it replaced are kept.
 * - A line is never brought back after it was edited or deleted meanwhile,
 *   even when the rewrite moved it, and a line both added appears once.
 */
export function mergeMemory(base: string, current: string, proposed: string): string {
	const b = docLines(base);
	const c = docLines(current);
	const p = docLines(proposed);

	const ours = diffLines(b, c);
	const diffed = diffLines(b, p);
	if (!ours || !diffed) {
		// Too large to diff: keep the current document and append the rewrite's new lines.
		const known = new Set([...b, ...c]);
		return finish([...c, ...p.filter((l) => l.trim() && !known.has(l))]);
	}

	const kept: Hunk[] = [];
	for (const h of lineByLine(diffed)) {
		if (h.start === h.end) {
			// An addition never undoes anything; inside a range changed meanwhile it goes after it.
			const inside = ours.find((o) => o.start < h.start && h.start < o.end);
			const at = inside ? inside.end : h.start;
			kept.push({ start: at, end: at, lines: h.lines });
		} else if (!ours.some((o) => o.start < h.end && h.start < o.end)) {
			kept.push(h);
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

	// A move is a deletion plus an addition, so one half can land without the
	// other. Each line may appear as often as the side that changed its count
	// wants: the other writer's count if it changed it, else the rewrite's.
	// Extra copies go, the rewrite's first.
	const nb = counts(b);
	const nc = counts(c);
	const np = counts(p);
	const have = counts(out.map((o) => o.text));
	const extra = new Map<string, number>();
	for (const [text, n] of have) {
		const before = nb.get(text) ?? 0;
		const mine = nc.get(text) ?? 0;
		const target = mine !== before ? mine : (np.get(text) ?? 0);
		if (n > target) extra.set(text, n - target);
	}
	const drop = new Set<number>();
	for (const rewriteFirst of [true, false]) {
		for (let i = out.length - 1; i >= 0; i--) {
			const left = extra.get(out[i].text) ?? 0;
			if (left > 0 && out[i].rewrite === rewriteFirst && !drop.has(i)) {
				drop.add(i);
				extra.set(out[i].text, left - 1);
			}
		}
	}
	return finish(out.filter((_, i) => !drop.has(i)).map((o) => o.text));
}
