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

/**
 * Three-way merge of a memory document (#34). The stop hook rewrote `base`
 * into `proposed` while another writer (the memory view, a late
 * `save_memory`) turned `base` into `current`. The other writer's changes
 * always stay: its edits, deletions and additions. The rewrite's changes are
 * applied where they touch only lines nobody else changed; a rewrite of a line
 * that was also edited or deleted meanwhile is dropped. New lines from the
 * rewrite are always kept, and a line both added is kept once.
 */
export function mergeMemory(base: string, current: string, proposed: string): string {
	const b = docLines(base);
	const c = docLines(current);
	const p = docLines(proposed);
	const baseSet = new Set(b);
	// Lines the other writer added: already in the result, so the rewrite doesn't add them twice.
	const addedMeanwhile = new Set(c.filter((l) => l.trim() && !baseSet.has(l)));
	const fresh = (l: string) => !addedMeanwhile.has(l);

	const ours = diffLines(b, c);
	const theirs = diffLines(b, p);
	if (!ours || !theirs) {
		// Too large to diff: keep the current document and append the rewrite's new lines.
		return finish([...c, ...p.filter((l) => l.trim() && !baseSet.has(l) && fresh(l))]);
	}

	const kept: Hunk[] = [];
	for (const h of theirs) {
		const lines = h.lines.filter(fresh);
		if (h.start === h.end) {
			// A pure addition never undoes anything; inside a range edited meanwhile it goes after it.
			const inside = ours.find((o) => o.start < h.start && h.start < o.end);
			const at = inside ? inside.end : h.start;
			// Both added at the same spot: a line they both added is kept once.
			const same = ours.find((o) => o.start === at && o.end === at);
			const add = same ? lines.filter((l) => !same.lines.includes(l)) : lines;
			if (add.length > 0) kept.push({ start: at, end: at, lines: add });
		} else if (!ours.some((o) => o.start < h.end && h.start < o.end)) {
			kept.push({ ...h, lines });
		}
	}

	// At one position: additions before a replaced range, the rewrite's before the other writer's.
	const order = (h: Hunk, side: number) => [h.start, h.start === h.end ? 0 : 1, side];
	const all = [
		...kept.map((h) => ({ h, key: order(h, 0) })),
		...ours.map((h) => ({ h, key: order(h, 1) }))
	].sort((x, y) => x.key[0] - y.key[0] || x.key[1] - y.key[1] || x.key[2] - y.key[2]);

	const out: string[] = [];
	let pos = 0;
	for (const { h } of all) {
		out.push(...b.slice(pos, h.start), ...h.lines);
		pos = Math.max(pos, h.end);
	}
	out.push(...b.slice(pos));
	return finish(out);
}
