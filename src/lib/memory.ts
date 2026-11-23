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

/** Word overlap (Jaccard) of two word sets, 0 to 1. Blank or punctuation-only lines score 0. */
function similarity(x: ReadonlySet<string>, y: ReadonlySet<string>): number {
	if (x.size === 0 || y.size === 0) return 0;
	let both = 0;
	for (const w of x) if (y.has(w)) both++;
	return both / (x.size + y.size - both);
}

/** Lines at least this similar (word overlap) are taken as two wordings of one line. */
const SAME_LINE = 0.5;

/** A line holding at least this share of a base line's words (two or more) also rewords it. */
const COVERS = 0.75;

const isHeading = (line: string) => /^#{1,6}\s/.test(line);

/** Words that negate what follows (English and Hungarian). */
const NEGATIONS = new Set(['not', 'no', 'never', 'cannot', 'nem', 'ne', 'soha', 'sose']);
/** Contraction stems that negate when followed by "t" (`don't` is `don` + `t`). */
const NEGATED_STEMS = new Set([
	...['don', 'doesn', 'didn', 'won', 'can', 'isn', 'aren', 'wasn', 'weren'],
	...['shouldn', 'couldn', 'wouldn', 'mustn', 'haven', 'hasn', 'hadn']
]);

/**
 * Whether `edited` negates the base line: a negation it adds sits right
 * before a word of the base line ("Do not deploy", "can't deploy").
 */
function negates(edited: string, base: ReadonlySet<string>): boolean {
	const tokens = edited.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
	for (let k = 0; k < tokens.length; k++) {
		let next = k + 1;
		if (NEGATED_STEMS.has(tokens[k]) && tokens[next] === 't') next++;
		else if (!NEGATIONS.has(tokens[k])) continue;
		if (next === k + 1 && base.has(tokens[k])) continue; // already in the base line
		if (next < tokens.length && base.has(tokens[next])) return true;
	}
	return false;
}

/** How likely `line` (its words) rewords the base line `bw`: word overlap, or covering most of it. */
function rewordScore(line: ReadonlySet<string>, bw: ReadonlySet<string>, heading: boolean): number {
	const score = similarity(line, bw);
	if (heading || bw.size < 2) return score;
	let both = 0;
	for (const w of bw) if (line.has(w)) both++;
	const cover = both / bw.size;
	return cover >= COVERS ? Math.max(score, cover) : score;
}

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
 *   A rewrite line already in either document counts as a move. Each other
 *   new line is paired by word overlap with the base line it most likely
 *   rewords: a rewording of an untouched line replaces it, a rewording (or
 *   split) of a line deleted meanwhile is dropped, a rewording of a line
 *   edited meanwhile is dropped if it brings back a word the edit removed
 *   and the document no longer has (it contradicts the edit), if the edit
 *   negates the line ("Do not deploy…"), or if it adds no words neither
 *   version has; otherwise it is added (a new fact). Anything else is added
 *   after the stretch.
 * - A line moved by the rewrite appears once, and not at all if it was
 *   edited or deleted meanwhile. A line both added appears once, except a
 *   heading, which can repeat across sections.
 * - Where both added lines at one spot, the rewrite's come first, unless the
 *   rewrite starts a new section there and the other writer's lines continue
 *   the section above.
 *
 * Lines are compared exactly, so a line the rewrite both moved and reworded
 * counts as a new line: if it was edited or deleted meanwhile, the rewrite's
 * wording can still appear elsewhere. Duplicates are preferred over losing a
 * fact.
 */
export function mergeMemory(base: string, current: string, proposed: string): string {
	const b = docLines(base);
	const c = docLines(current);
	const p = docLines(proposed);

	const same = (x: readonly string[], y: readonly string[]) =>
		x.length === y.length && x.every((l, i) => l === y[i]);
	if (same(b, c)) return finish(p);
	if (same(b, p) || same(c, p)) return finish(c);

	const ours = diffLines(b, c);
	const theirs = diffLines(b, p);
	if (!ours || !theirs) {
		// Too large to diff: keep the current document and append the rewrite's new lines.
		const known = new Set([...b, ...c]);
		return finish([...c, ...p.filter((l) => l.trim() && !known.has(l))]);
	}

	const baseSet = new Set(b);
	const currentSet = new Set(c);
	const baseWords = b.map(words);
	const currentWords = new Set(c.flatMap((l) => [...words(l)]));
	const nb = counts(b);
	const nc = counts(c);
	const np = counts(p);
	// An addition inside a range changed meanwhile goes after that range.
	const after = (at: number) => ours.find((o) => o.start < at && at < o.end)?.end ?? at;

	// Which line of the other writer's change is the new version of each base line it covers:
	// best word-overlap pairs first, then leftovers in order when as many remain on each side.
	// A base line with no counterpart was deleted meanwhile.
	const versionCache = new Map<Hunk, Map<number, string>>();
	const versionsOf = (o: Hunk): Map<number, string> => {
		const known = versionCache.get(o);
		if (known) return known;
		const map = new Map<number, string>();
		const lineWords = o.lines.map(words);
		const pairs: { i: number; n: number; score: number }[] = [];
		for (let i = o.start; i < o.end; i++) {
			lineWords.forEach((w, n) => {
				const score = similarity(w, baseWords[i]);
				if (score >= SAME_LINE) pairs.push({ i, n, score });
			});
		}
		pairs.sort((x, y) => y.score - x.score || x.i - y.i || x.n - y.n);
		const used = new Set<number>();
		for (const { i, n } of pairs) {
			if (map.has(i) || used.has(n)) continue;
			map.set(i, o.lines[n]);
			used.add(n);
		}
		const restBase: number[] = [];
		for (let i = o.start; i < o.end; i++) if (!map.has(i)) restBase.push(i);
		const restLines = o.lines.filter((l, n) => !used.has(n) && l.trim());
		if (restBase.length === restLines.length) restBase.forEach((i, k) => map.set(i, restLines[k]));
		versionCache.set(o, map);
		return map;
	};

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
		const fresh: { line: string; w: Set<string> }[] = [];
		const added: string[] = [];
		for (const line of h.lines) {
			const same = theirLines.indexOf(line);
			if (same >= 0)
				theirLines.splice(same, 1); // the same change on both sides
			// A line already in either document is a move: added, and the count pass keeps one copy.
			else if (baseSet.has(line) || currentSet.has(line)) added.push(line);
			else fresh.push({ line, w: words(line) });
		}
		// Pair each new line with the base line it most likely rewords, best pairs first.
		// An untouched base line takes one rewording; a line changed meanwhile may take
		// several (a split), and each is judged against the change.
		const mineOf = (i: number) => ours.filter((o) => o.start <= i && i < o.end);
		const pairs: { n: number; i: number; score: number }[] = [];
		fresh.forEach((f, n) => {
			for (let i = h.start; i < h.end; i++) {
				const score = rewordScore(f.w, baseWords[i], isHeading(b[i]));
				if (score >= SAME_LINE) pairs.push({ n, i, score });
			}
		});
		pairs.sort((x, y) => y.score - x.score || x.n - y.n || x.i - y.i);
		const pairedLine = new Map<number, number>();
		const usedBase = new Set<number>();
		for (const { n, i } of pairs) {
			if (pairedLine.has(n) || usedBase.has(i)) continue;
			pairedLine.set(n, i);
			if (mineOf(i).length === 0) usedBase.add(i);
		}
		fresh.forEach((f, n) => {
			const i = pairedLine.get(n);
			if (i === undefined) return void added.push(f.line);
			const mine = mineOf(i);
			if (mine.length === 0) {
				kept.push({ start: i, end: i + 1, lines: [f.line] }); // rewords an untouched line
				return;
			}
			// The other writer's version of this line: its counterpart in the change, or the
			// line itself when it was only moved (still there as often as before).
			const version =
				mine.map((o) => versionsOf(o).get(i)).find((v) => v !== undefined) ??
				((nc.get(b[i]) ?? 0) >= (nb.get(b[i]) ?? 0) ? b[i] : undefined);
			// Deleted meanwhile: the rewording goes too.
			if (version === undefined) return;
			// Edited meanwhile: the edit wins. A rewording that brings back a word the edit
			// removed (and the document no longer has anywhere) contradicts it and goes; one
			// that only adds words neither version has (a new fact) is added.
			const vw = words(version);
			if ([...baseWords[i]].some((w) => !vw.has(w) && !currentWords.has(w) && f.w.has(w))) return;
			// An edit that negates the line ("Do not deploy on Friday") overrules any rewording of it.
			if (negates(version, baseWords[i]) && !negates(f.line, baseWords[i])) return;
			if ([...f.w].some((w) => !baseWords[i].has(w) && !vw.has(w))) added.push(f.line);
		});
		if (added.length > 0) {
			const at = after(h.end);
			kept.push({ start: at, end: at, lines: added });
		}
	}

	// At one position: additions before a replaced range, the rewrite's before the other writer's.
	// A new section from the rewrite goes after lines the other writer added to the section above.
	const startsSection = (h: Hunk) => isHeading(h.lines.find((l) => l.trim()) ?? '');
	const continuesSection = new Set(
		ours.filter((o) => o.start === o.end && !startsSection(o)).map((o) => o.start)
	);
	const order = (h: Hunk, side: number) => {
		const insertion = h.start === h.end;
		const late = side === 0 && insertion && startsSection(h) && continuesSection.has(h.start);
		return [h.start, insertion ? 0 : 1, late ? 2 : side];
	};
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
	// count allow (copies both added count once, except headings, which
	// repeat across sections); extra copies the rewrite put in are dropped.
	// Blank lines are left alone.
	const extra = new Map<string, number>();
	for (const [text, n] of counts(out.map((o) => o.text))) {
		if (!text.trim()) continue;
		const before = nb.get(text) ?? 0;
		const dc = (nc.get(text) ?? 0) - before;
		const dp = (np.get(text) ?? 0) - before;
		const both = dc > 0 && dp > 0 && !isHeading(text) ? Math.min(dc, dp) : 0;
		const target = Math.max(0, before + dc + dp - both);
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
