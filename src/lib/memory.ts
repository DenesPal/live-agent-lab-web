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
	/** Each line's heading level in the document it came from (see `headingLevels`). */
	levels: number[];
}

/** Above this many diff cells (lines × lines), merging falls back to appending. */
const MAX_DIFF_CELLS = 4_000_000;

const docLines = (text: string): string[] => {
	const out = text.split('\n').map((l) => l.trimEnd());
	while (out.length > 0 && out[out.length - 1] === '') out.pop();
	return out;
};

/** The level `headingLevels` gives a line that isn't a heading. */
const NOT_HEADING = 7;

const isHeading = (level: number) => level < NOT_HEADING;

/**
 * Each line's heading level (1 to 6), or NOT_HEADING. A `# comment` line inside a fenced
 * code block (``` or ~~~, as in CommonMark) is not a heading; an unclosed fence runs to
 * the end of the document. Fences are found at the top level only (up to three spaces of
 * indent), without tracking lists or quotes.
 */
function headingLevels(lines: readonly string[]): number[] {
	let fence: { char: string; length: number } | undefined;
	return lines.map((line) => {
		const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
		if (fence) {
			// Closed by a run of the same character, at least as long, with nothing after it.
			const [run, rest] = marker ? [marker[1], marker[2]] : ['', ''];
			if (run[0] === fence.char && run.length >= fence.length && !rest.trim()) fence = undefined;
			return NOT_HEADING;
		}
		// A backtick fence's info string can't hold a backtick (that line is inline code).
		if (marker && !(marker[1][0] === '`' && marker[2].includes('`'))) {
			fence = { char: marker[1][0], length: marker[1].length };
			return NOT_HEADING;
		}
		return /^(#{1,6})\s/.exec(line)?.[1].length ?? NOT_HEADING;
	});
}

/** The changes that turn `base` into `other` (a line diff), or undefined if too large. */
function diffLines(
	base: readonly string[],
	other: readonly string[],
	otherLevels: readonly number[]
): Hunk[] | undefined {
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
			open = { start: pre + i, end: pre + i, lines: [], levels: [] };
			hunks.push(open);
		}
		if (j < b.length && (i === a.length || lcs[i * w + j + 1] >= lcs[(i + 1) * w + j])) {
			open.lines.push(b[j]);
			open.levels.push(otherLevels[pre + j]);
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
 *   split) of a line edited, deleted or moved meanwhile is dropped (the
 *   change made meanwhile wins, even over a new fact), and anything else is
 *   added after the stretch. A line the rewrite deleted elsewhere stays when
 *   a dropped rewording absorbed it.
 * - A line moved by the rewrite appears once, and not at all if it was
 *   edited or deleted meanwhile. A line both added appears once, except a
 *   heading, which can repeat across sections.
 * - Where both added lines at one spot, the rewrite's come first, unless the
 *   rewrite starts a new section there and the other writer's lines continue
 *   the section above (plain lines, or a subsection deeper than the highest
 *   heading the rewrite adds there). The other writer's lines from a heading
 *   at that level or higher go after the rewrite's new sections.
 *
 * Headings are lines starting with `#` to `######` and a space, outside fenced
 * code blocks. Each line keeps the heading level it had in the document it came
 * from, even where a fence the other writer added or removed changes that.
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

	const lb = headingLevels(b);
	const lc = headingLevels(c);
	const lp = headingLevels(p);
	const ours = diffLines(b, c, lc);
	const theirs = diffLines(b, p, lp);
	if (!ours || !theirs) {
		// Too large to diff: keep the current document and append the rewrite's new lines.
		const known = new Set([...b, ...c]);
		return finish([...c, ...p.filter((l) => l.trim() && !known.has(l))]);
	}

	const baseSet = new Set(b);
	const currentSet = new Set(c);
	const baseWords = b.map(words);
	// An addition inside a range changed meanwhile goes after that range.
	const after = (at: number) => ours.find((o) => o.start < at && at < o.end)?.end ?? at;

	const kept: Hunk[] = [];
	const clean: Hunk[] = []; // the rewrite's changes to stretches nobody else touched
	// Rewordings dropped for a change made meanwhile: their words, and the words they had
	// beyond the base line they reworded (where a folded-in line would show).
	const dropped: { line: string; w: Set<string>; extra: Set<string> }[] = [];
	for (const h of theirs) {
		const overlapping = ours.filter((o) => o.start < h.end && h.start < o.end);
		if (h.start === h.end) {
			const at = after(h.start);
			// Both added the very same lines at this spot: keep them once.
			const same = ours.some(
				(o) => o.start === at && o.end === at && o.lines.join('\n') === h.lines.join('\n')
			);
			if (!same) kept.push({ ...h, start: at, end: at });
			continue;
		}
		if (overlapping.length === 0) {
			kept.push(h);
			clean.push(h);
			continue;
		}
		// Both changed this stretch: keep the other writer's version, take the rewrite's lines one by one.
		const theirLines = overlapping.flatMap((o) => o.lines);
		const fresh: { line: string; level: number; w: Set<string> }[] = [];
		const added: Hunk = { start: 0, end: 0, lines: [], levels: [] };
		const add = (line: string, level: number) => {
			added.lines.push(line);
			added.levels.push(level);
		};
		h.lines.forEach((line, k) => {
			const level = h.levels[k];
			const same = theirLines.indexOf(line);
			if (same >= 0)
				theirLines.splice(same, 1); // the same change on both sides
			// A line already in either document is a move: added, and the count pass keeps one copy.
			else if (baseSet.has(line) || currentSet.has(line)) add(line, level);
			else fresh.push({ line, level, w: words(line) });
		});
		// Pair each new line with the base line it most likely rewords, best pairs first.
		// An untouched base line takes one rewording; a line changed meanwhile may take
		// several (a split), and all of them are dropped.
		const mineOf = (i: number) => ours.filter((o) => o.start <= i && i < o.end);
		const pairs: { n: number; i: number; score: number }[] = [];
		fresh.forEach((f, n) => {
			for (let i = h.start; i < h.end; i++) {
				const score = rewordScore(f.w, baseWords[i], isHeading(lb[i]));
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
			if (i === undefined) return void add(f.line, f.level);
			// Edited, deleted or moved meanwhile: the other writer's change wins, so its
			// rewording goes, also when it rewords such a line besides its best match (a merge
			// of two lines). A fact it added comes back on a later run, a contradiction wouldn't.
			let changed = mineOf(i).length > 0 ? i : -1;
			for (let j = h.start; j < h.end && changed < 0; j++) {
				const score = rewordScore(f.w, baseWords[j], isHeading(lb[j]));
				if (score >= SAME_LINE && mineOf(j).length > 0) changed = j;
			}
			if (changed >= 0) {
				const extra = new Set([...f.w].filter((w) => !baseWords[changed].has(w)));
				return void dropped.push({ line: f.line, w: f.w, extra });
			}
			kept.push({ start: i, end: i + 1, lines: [f.line], levels: [f.level] }); // rewords an untouched line
		});
		if (added.lines.length > 0) {
			const at = after(h.end);
			kept.push({ ...added, start: at, end: at });
		}
	}

	// A line the rewrite deleted elsewhere may have been folded into a dropped rewording:
	// keep it, so a fact already in memory isn't lost with the rewording.
	const restored: Hunk[] = [];
	const nb = counts(b);
	const nc = counts(c);
	const np = counts(p);
	const droppedLines = new Set(dropped.map((d) => d.line));
	const rewritten = p.filter((l) => !baseSet.has(l) && !droppedLines.has(l)).map(words);
	// The dropped line holds some of the base line's words beyond what it reworded, and at
	// least half of them.
	const foldedInto = (bw: ReadonlySet<string>, d: (typeof dropped)[number]) => {
		const shared = [...bw].filter((w) => d.w.has(w));
		return shared.some((w) => d.extra.has(w)) && shared.length * 2 >= bw.size;
	};
	const isFolded = (i: number) => {
		const bw = baseWords[i];
		if (bw.size === 0) return false;
		// Every copy still in the rewrite: this one was kept or moved.
		if ((np.get(b[i]) ?? 0) >= (nb.get(b[i]) ?? 0)) return false;
		// Another rewrite line holds all its words: that one carries it.
		if (rewritten.some((w) => [...bw].every((x) => w.has(x)))) return false;
		return dropped.some((d) => foldedInto(bw, d));
	};
	for (const h of clean) {
		const folded: number[] = [];
		for (let i = h.start; i < h.end; i++) if (isFolded(i)) folded.push(i);
		if (folded.length > 0) {
			const lines = folded.map((i) => b[i]);
			restored.push({ start: h.start, end: h.start, lines, levels: folded.map((i) => lb[i]) });
		}
	}

	// An insertion's heading level is that of its first nonblank line.
	const level = (h: Hunk) => {
		const first = h.lines.findIndex((l) => l.trim());
		return first < 0 ? NOT_HEADING : h.levels[first];
	};
	// Splits an insertion before line `at`; blank lines just above it go with the second part.
	const split = (h: Hunk, at: number): Hunk[] => {
		let cut = at;
		while (cut > 0 && !h.lines[cut - 1].trim()) cut--;
		return [
			{ ...h, lines: h.lines.slice(0, cut), levels: h.levels.slice(0, cut) },
			{ ...h, lines: h.lines.slice(cut), levels: h.levels.slice(cut) }
		];
	};

	// An insertion from the rewrite that continues a section and then starts a new one is
	// split at the heading, so the new section can go after the other writer's additions.
	for (let k = kept.length - 1; k >= 0; k--) {
		const h = kept[k];
		if (h.start !== h.end) continue;
		const at = h.levels.findIndex(isHeading);
		if (at <= 0 || !h.lines.slice(0, at).some((l) => l.trim())) continue;
		kept.splice(k, 1, ...split(h, at));
	}

	// At one position: additions before a replaced range, the rewrite's before the other writer's.
	// A new section from the rewrite goes after lines the other writer added to the section above:
	// plain lines, or a subsection deeper than the highest heading in the new sections, which
	// would otherwise end that subsection early. If the other writer's lines then start a section
	// at that level or higher, that part goes after the new sections.
	const deepest = new Map<number, number>(); // per position, the other writer's insertion level
	for (const o of ours) {
		if (o.start === o.end) deepest.set(o.start, Math.max(deepest.get(o.start) ?? 0, level(o)));
	}
	const highest = (h: Hunk) => h.levels.reduce((m, l) => Math.min(m, l), NOT_HEADING);
	const late = (h: Hunk) =>
		h.start === h.end && highest(h) <= 6 && (deepest.get(h.start) ?? 0) > highest(h);
	// Per position, the highest heading level in the rewrite's late new sections there.
	const newSection = new Map<number, number>();
	for (const h of kept) {
		if (late(h)) {
			newSection.set(h.start, Math.min(newSection.get(h.start) ?? NOT_HEADING, highest(h)));
		}
	}
	const mine: { h: Hunk; after: boolean }[] = [];
	for (const o of ours) {
		const at = o.start === o.end ? newSection.get(o.start) : undefined;
		const cut = at === undefined ? -1 : o.levels.findIndex((l) => l <= at);
		if (cut <= 0) mine.push({ h: o, after: false });
		else {
			const [head, tail] = split(o, cut);
			mine.push({ h: head, after: false }, { h: tail, after: true });
		}
	}
	const order = (h: Hunk, rank: number) => [h.start, h.start === h.end ? 0 : 1, rank];
	const all = [
		...kept.map((h) => ({ h, rewrite: true, key: order(h, late(h) ? 2 : 0) })),
		...mine.map(({ h, after }) => ({ h, rewrite: false, key: order(h, after ? 3 : 1) })),
		...restored.map((h) => ({ h, rewrite: false, key: order(h, 1) }))
	].sort((x, y) => x.key[0] - y.key[0] || x.key[1] - y.key[1] || x.key[2] - y.key[2]);

	const out: { text: string; level: number; rewrite: boolean }[] = [];
	const keep = (lines: readonly string[], levels: readonly number[], rewrite: boolean) => {
		lines.forEach((text, k) => out.push({ text, level: levels[k], rewrite }));
	};
	let pos = 0;
	for (const { h, rewrite } of all) {
		keep(b.slice(pos, h.start), lb.slice(pos, h.start), false);
		keep(h.lines, h.levels, rewrite);
		pos = Math.max(pos, h.end);
	}
	keep(b.slice(pos), lb.slice(pos), false);

	// A move is a deletion plus an addition, and only one half may have
	// applied. Each line may appear as often as both sides' changes to its
	// count allow (copies both added count once, except headings, which
	// repeat across sections); extra copies the rewrite put in are dropped.
	// Headings and other lines with the same text are counted apart. Blank
	// lines are left alone.
	const plain = (lines: readonly string[], levels: readonly number[]) =>
		counts(lines.filter((_, i) => !isHeading(levels[i])));
	const [pb, pc, pp] = [plain(b, lb), plain(c, lc), plain(p, lp)];
	const outHeadings = counts(out.filter((o) => isHeading(o.level)).map((o) => o.text));
	// Per text: extra heading copies, extra other copies, and any rest, which only a line
	// fenced or unfenced between the documents can leave. When a kind's extra copies aren't
	// the rewrite's, they stay: a duplicate is better than dropping another line instead.
	const extra = new Map<string, { heading: number; plain: number; rest: number }>();
	for (const [text, n] of counts(out.map((o) => o.text))) {
		if (!text.trim()) continue;
		const [b0, c0, p0] = [nb, nc, np].map((m) => m.get(text) ?? 0);
		const [pb0, pc0, pp0] = [pb, pc, pp].map((m) => m.get(text) ?? 0);
		const both = pc0 > pb0 && pp0 > pb0 ? Math.min(pc0 - pb0, pp0 - pb0) : 0;
		const headingTarget = Math.max(0, c0 - pc0 + (p0 - pp0) - (b0 - pb0));
		const plainTarget = Math.max(0, pc0 + pp0 - pb0 - both);
		const excess = n - Math.max(0, c0 + p0 - b0 - both);
		if (excess <= 0) continue;
		const outHeading = outHeadings.get(text) ?? 0;
		const heading = Math.min(excess, Math.max(0, outHeading - headingTarget));
		const plainExtra = Math.min(excess - heading, Math.max(0, n - outHeading - plainTarget));
		extra.set(text, { heading, plain: plainExtra, rest: excess - heading - plainExtra });
	}
	const drop = new Set<number>();
	for (const pass of ['by kind', 'rest'] as const) {
		for (let i = out.length - 1; i >= 0; i--) {
			const e = extra.get(out[i].text);
			if (!e || !out[i].rewrite || drop.has(i)) continue;
			const key = pass === 'rest' ? 'rest' : isHeading(out[i].level) ? 'heading' : 'plain';
			if (e[key] > 0) {
				drop.add(i);
				e[key]--;
			}
		}
	}
	return finish(out.filter((_, i) => !drop.has(i)).map((o) => o.text));
}
