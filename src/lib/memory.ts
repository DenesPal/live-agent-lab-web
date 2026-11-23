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

/**
 * The levels `headingLevels` gives a line in a fenced code block: inside it, or its
 * opening or closing fence. All three are at least FENCED.
 */
const FENCED = 8;
const FENCE_OPEN = 9;
const FENCE_CLOSE = 10;

/** A fence line: three or more backticks or tildes, up to three spaces of indent. */
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

const isHeading = (level: number) => level < NOT_HEADING;

/** How a line takes part in a fenced code block: its opening or closing fence, or inside. */
type FenceRole = 'open' | 'inside' | 'close' | undefined;

/**
 * Finds the fenced code blocks of a document (``` or ~~~, as in CommonMark). An unclosed
 * fence runs to the end of the document. Fences are found at the top level only (up to
 * three spaces of indent), without tracking lists or quotes.
 */
function fenceRoles(lines: readonly string[]): FenceRole[] {
	let fence: { char: string; length: number } | undefined;
	return lines.map((line): FenceRole => {
		const marker = FENCE.exec(line);
		if (fence) {
			// Closed by a run of the same character, at least as long, with nothing after it.
			const [run, rest] = marker ? [marker[1], marker[2]] : ['', ''];
			if (run[0] !== fence.char || run.length < fence.length || rest.trim()) return 'inside';
			fence = undefined;
			return 'close';
		}
		// A backtick fence's info string can't hold a backtick (that line is inline code).
		if (!marker || (marker[1][0] === '`' && marker[2].includes('`'))) return undefined;
		fence = { char: marker[1][0], length: marker[1].length };
		return 'open';
	});
}

/**
 * Each line's heading level (1 to 6), NOT_HEADING for a line outside code blocks that
 * isn't a heading, or a FENCED level for a line in a code block (fence lines included).
 * A `#` line inside a code block is not a heading.
 */
function headingLevels(lines: readonly string[]): number[] {
	const roles = fenceRoles(lines);
	const fenced = { open: FENCE_OPEN, inside: FENCED, close: FENCE_CLOSE };
	return lines.map((line, i) => {
		const role = roles[i];
		return role ? fenced[role] : (/^(#{1,6})\s/.exec(line)?.[1].length ?? NOT_HEADING);
	});
}

/**
 * The fenced code blocks among `lines`, given their levels: line range and text. A block
 * runs from an opening fence to its closing fence, or to the end of the lines that are
 * fenced.
 */
function fencedBlocks(lines: readonly string[], levels: readonly number[]) {
	const found: { start: number; end: number; key: string }[] = [];
	let start = -1;
	const end = (at: number) => {
		if (start >= 0) found.push({ start, end: at, key: lines.slice(start, at).join('\n') });
		start = -1;
	};
	lines.forEach((_, i) => {
		if (levels[i] < FENCED) return end(i);
		if (start < 0 || levels[i] === FENCE_OPEN) {
			end(i);
			start = i;
		}
		if (levels[i] === FENCE_CLOSE) end(i + 1);
	});
	end(lines.length);
	return found;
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
 *   heading, which can repeat across sections. A fenced code block is
 *   counted whole, fence lines included: a block both added appears once, and
 *   its lines (fences too) are never dropped one by one.
 * - Where both added lines at one spot, the rewrite's come first, unless the
 *   rewrite starts a new section there and the other writer's lines continue
 *   the section above (plain lines, or a subsection deeper than the highest
 *   heading the rewrite adds there). The other writer's lines from a heading
 *   at that level or higher go after the rewrite's new sections. A code block
 *   the rewrite adds goes after the other writer's lines that close a block at
 *   that spot, not inside it.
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
		// A code block of the rewrite is added whole, or not at all if either document has it.
		const known = new Set([...b, ...c]);
		const knownBlocks = new Set([...fencedBlocks(b, lb), ...fencedBlocks(c, lc)].map((f) => f.key));
		const blocks = new Map(fencedBlocks(p, lp).map((f) => [f.start, f]));
		const added: string[] = [];
		for (let i = 0; i < p.length; i++) {
			const block = blocks.get(i);
			if (!block) {
				if (lp[i] < FENCED && p[i].trim() && !known.has(p[i])) added.push(p[i]);
				continue;
			}
			if (!knownBlocks.has(block.key)) added.push(...p.slice(block.start, block.end));
			i = block.end - 1;
		}
		return finish([...c, ...added]);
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
			// A closing fence both added for a block that began earlier counts once, after the
			// rewrite's lines.
			const end = h.lines.length - 1;
			const closer =
				h.levels[end] === FENCE_CLOSE &&
				h.levels.slice(0, end).every((l) => l === FENCED) &&
				ours.some(
					(o) =>
						o.start === at &&
						o.end === at &&
						o.levels[0] === FENCE_CLOSE &&
						o.lines[0] === h.lines[end]
				);
			const lines = closer ? h.lines.slice(0, end) : h.lines;
			if (!same && lines.length > 0) {
				kept.push({ ...h, start: at, end: at, lines, levels: h.levels.slice(0, lines.length) });
			}
			continue;
		}
		if (overlapping.length === 0) {
			kept.push(h);
			clean.push(h);
			continue;
		}
		// Both changed this stretch: keep the other writer's version, take the rewrite's lines one by one.
		// The other writer's lines here, each with its fence role and the change it came from.
		const theirs = overlapping.flatMap((o, hunk) =>
			o.lines.map((line, k) => ({ line, level: o.levels[k], hunk }))
		);
		const fresh: { line: string; level: number; w: Set<string> }[] = [];
		const added: Hunk = { start: 0, end: 0, lines: [], levels: [] };
		const add = (line: string, level: number) => {
			added.lines.push(line);
			added.levels.push(level);
		};
		// A code block the rewrite added, from its opening fence to its closing one, is taken
		// whole: it matches a copy within one of the other writer's changes (same text, same
		// fence roles), or is added with its fences. A fence line never matches on its own.
		const blocks = new Map(
			fencedBlocks(h.lines, h.levels)
				.filter((f) => h.levels[f.start] === FENCE_OPEN && h.levels[f.end - 1] === FENCE_CLOSE)
				.map((f) => [f.start, f])
		);
		const mineOf = (i: number) => ours.filter((o) => o.start <= i && i < o.end);
		// The base line, changed meanwhile, that a new line rewords: the other writer's change
		// wins over it (see below).
		const rewordsChanged = (w: ReadonlySet<string>) => {
			for (let j = h.start; j < h.end; j++) {
				if (rewordScore(w, baseWords[j], isHeading(lb[j])) >= SAME_LINE && mineOf(j).length > 0)
					return j;
			}
			return -1;
		};
		let blockEnd = 0;
		const goes = new Set<number>(); // lines of a rejected block that are dropped
		const loose = new Set<number>(); // its other lines, which are no longer in a block
		h.lines.forEach((line, k) => {
			const level = loose.has(k) ? NOT_HEADING : h.levels[k];
			const block = blocks.get(k);
			if (block) {
				const lines = h.lines.slice(block.start, block.end);
				const at = theirs.findIndex((t, i) =>
					lines.every((l, j) => {
						const other = theirs[i + j];
						return (
							other?.hunk === t.hunk &&
							other.line === l &&
							other.level === h.levels[block.start + j]
						);
					})
				);
				// A block that rewords a line changed meanwhile goes, as such a line would.
				// Its fences and rewordings go; its other lines are handled one by one below, so
				// a line it moved into the block is not lost with it.
				const reworded = lines
					.map((l, j) => ({ line: l, j, w: words(l) }))
					.filter(
						({ line: l, j }) =>
							h.levels[block.start + j] === FENCED &&
							l.trim() &&
							!baseSet.has(l) &&
							!currentSet.has(l)
					)
					.map((f) => ({ ...f, changed: rewordsChanged(f.w) }))
					.filter((f) => f.changed >= 0);
				if (at >= 0) {
					theirs.splice(at, lines.length);
					blockEnd = block.end;
				} else if (reworded.length > 0) {
					for (let j = block.start; j < block.end; j++) {
						if (h.levels[j] !== FENCED) goes.add(j);
						else loose.add(j);
					}
					for (const f of reworded) {
						goes.add(block.start + f.j);
						const extra = new Set([...f.w].filter((w) => !baseWords[f.changed].has(w)));
						dropped.push({ line: f.line, w: f.w, extra });
					}
				} else {
					lines.forEach((l, j) => add(l, h.levels[block.start + j]));
					blockEnd = block.end;
				}
			}
			if (k < blockEnd || goes.has(k)) return;
			const same =
				level === FENCE_OPEN || level === FENCE_CLOSE
					? -1
					: theirs.findIndex((t) => t.line === line);
			if (same >= 0)
				theirs.splice(same, 1); // the same change on both sides
			// A line already in either document is a move: added, and the count pass keeps one copy.
			// A fence line is added as it is, since a block is only counted whole.
			else if (
				level === FENCE_OPEN ||
				level === FENCE_CLOSE ||
				baseSet.has(line) ||
				currentSet.has(line)
			)
				add(line, level);
			else fresh.push({ line, level, w: words(line) });
		});
		// Pair each new line with the base line it most likely rewords, best pairs first.
		// An untouched base line takes one rewording; a line changed meanwhile may take
		// several (a split), and all of them are dropped.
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
	// The other writer's insertion that closes a code block goes before a code block the
	// rewrite inserts at the same spot: that one would land inside the block it closes.
	// A new block starts with an opening fence; a closing one ends a block begun earlier.
	const startsBlock = (h: Hunk) =>
		h.levels.find((l) => l === FENCE_OPEN || l === FENCE_CLOSE) === FENCE_OPEN;
	const rewriteBlocks = new Set(
		kept.filter((h) => h.start === h.end && startsBlock(h)).map((h) => h.start)
	);
	const mine: { h: Hunk; rank: number }[] = [];
	for (const o of ours) {
		// Its first fence line, if that closes a block opened before the insertion.
		const fence = o.levels.findIndex((l) => l === FENCE_OPEN || l === FENCE_CLOSE);
		const closes = fence >= 0 && o.levels[fence] === FENCE_CLOSE ? fence : -1;
		let rest = o;
		if (o.start === o.end && closes >= 0 && rewriteBlocks.has(o.start)) {
			mine.push({
				h: { ...o, lines: o.lines.slice(0, closes + 1), levels: o.levels.slice(0, closes + 1) },
				rank: -1
			});
			rest = { ...o, lines: o.lines.slice(closes + 1), levels: o.levels.slice(closes + 1) };
			if (rest.lines.length === 0) continue;
		}
		const at = rest.start === rest.end ? newSection.get(rest.start) : undefined;
		const cut = at === undefined ? -1 : rest.levels.findIndex((l) => l <= at);
		if (cut <= 0) mine.push({ h: rest, rank: 1 });
		else {
			const [head, tail] = split(rest, cut);
			mine.push({ h: head, rank: 1 }, { h: tail, rank: 3 });
		}
	}
	const order = (h: Hunk, rank: number) => [h.start, h.start === h.end ? 0 : 1, rank];
	const all = [
		...kept.map((h) => ({ h, rewrite: true, key: order(h, late(h) ? 2 : 0) })),
		...mine.map(({ h, rank }) => ({ h, rewrite: false, key: order(h, rank) })),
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
	// lines are left alone. Fence lines are never counted or dropped one by one,
	// and nor are the lines in a code block: that could leave a block open or
	// closed wrongly. A block is counted as a whole instead, first.
	const drop = new Set<number>();
	// A block's text is its key. Only a block made entirely of the rewrite's lines can go,
	// and only one the rewrite has a copy of.
	const blockCounts = (lines: readonly string[], levels: readonly number[]) =>
		counts(fencedBlocks(lines, levels).map((f) => f.key));
	const [bb, bc, bp] = [blockCounts(b, lb), blockCounts(c, lc), blockCounts(p, lp)];
	// Blocks of the assembled document, whose fences may differ from those the lines had.
	const texts = out.map((o) => o.text);
	const outLevels = headingLevels(texts);
	const outBlocks = fencedBlocks(texts, outLevels);
	const blockTotal = counts(outBlocks.map((f) => f.key));
	for (let k = outBlocks.length - 1; k >= 0; k--) {
		const { start, end, key } = outBlocks[k];
		const [b0, c0, p0] = [bb, bc, bp].map((m) => m.get(key) ?? 0);
		const both = c0 > b0 && p0 > b0 ? Math.min(c0 - b0, p0 - b0) : 0;
		const excess = (blockTotal.get(key) ?? 0) - Math.max(0, c0 + p0 - b0 - both);
		if (p0 === 0 || excess <= 0 || !out.slice(start, end).every((o) => o.rewrite)) continue;
		for (let i = start; i < end; i++) drop.add(i);
		blockTotal.set(key, (blockTotal.get(key) ?? 0) - 1);
	}

	// The other lines. Lines in a code block count like any other, but only a line outside
	// code blocks can go; fence lines don't count.
	const isFence = (level: number) => level === FENCE_OPEN || level === FENCE_CLOSE;
	const counted = (lines: readonly string[], levels: readonly number[], plainOnly: boolean) =>
		counts(lines.filter((l, i) => !isFence(levels[i]) && !(plainOnly && isHeading(levels[i]))));
	const [ob, oc, op] = [counted(b, lb, false), counted(c, lc, false), counted(p, lp, false)];
	const [pb, pc, pp] = [counted(b, lb, true), counted(c, lc, true), counted(p, lp, true)];
	const inBlock = (i: number) => out[i].level >= FENCED || outLevels[i] >= FENCED;
	const live = out.filter((o, i) => !drop.has(i) && !isFence(o.level) && !isFence(outLevels[i]));
	const outHeadings = counts(live.filter((o) => isHeading(o.level)).map((o) => o.text));
	// Per text: extra heading copies, extra other copies, and any rest, which only a line
	// fenced or unfenced between the documents can leave. When a kind's extra copies aren't
	// the rewrite's, they stay: a duplicate is better than dropping another line instead.
	const extra = new Map<string, { heading: number; plain: number; rest: number }>();
	for (const [text, n] of counts(live.map((o) => o.text))) {
		if (!text.trim()) continue;
		const [b0, c0, p0] = [ob, oc, op].map((m) => m.get(text) ?? 0);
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
	for (const pass of ['by kind', 'rest'] as const) {
		for (let i = out.length - 1; i >= 0; i--) {
			const e = extra.get(out[i].text);
			if (!e || inBlock(i) || !out[i].rewrite || drop.has(i)) continue;
			const key = pass === 'rest' ? 'rest' : isHeading(out[i].level) ? 'heading' : 'plain';
			if (e[key] > 0) {
				drop.add(i);
				e[key]--;
			}
		}
	}
	// A block the rewrite opened must not stay open: its closing fence may have gone with a
	// change the other writer made. Drop that opening fence, so the rest of the document is
	// not read as code. A block either document left open is theirs, and stays, and so does
	// the rewrite's own unclosed block at the end. Only the opening fence goes: what the block
	// held stays as it is, and is not scanned again.
	const rest = out.filter((_, i) => !drop.has(i));
	// A fence line of the rewrite that is not paired with another of its own can change which
	// fences of the other writer open and close a block. Then drop those lone fence lines, so
	// the other writer's code blocks stay as they were.
	const roles = headingLevels(rest.map((o) => o.text));
	if (
		rest.some((o, i) => !o.rewrite && isFence(o.level) && isFence(roles[i]) && o.level !== roles[i])
	) {
		const paired = new Set<number>();
		for (const f of fencedBlocks(
			rest.map((o) => o.text),
			roles
		)) {
			if (roles[f.end - 1] === FENCE_CLOSE && rest[f.start].rewrite && rest[f.end - 1].rewrite) {
				paired.add(f.start).add(f.end - 1);
			}
		}
		for (let i = rest.length - 1; i >= 0; i--) {
			if (rest[i].rewrite && isFence(rest[i].level) && !paired.has(i)) rest.splice(i, 1);
		}
	}
	const pBlocks = fencedBlocks(p, lp);
	const pLast = pBlocks[pBlocks.length - 1];
	const pOpener = pLast && lp[pLast.end - 1] !== FENCE_CLOSE ? p[pLast.start] : null;
	// That block's opening fence is the last of the rewrite's lines with its text.
	const pOpenerAt = rest.findLastIndex(
		(o) => o.rewrite && o.level === FENCE_OPEN && o.text === pOpener
	);
	const keptTexts = rest.map((o) => o.text);
	const keptLevels = headingLevels(keptTexts);
	const open = fencedBlocks(keptTexts, keptLevels).find(
		(f) =>
			keptLevels[f.end - 1] !== FENCE_CLOSE &&
			rest[f.start].rewrite &&
			!(f.end === keptTexts.length && f.start === pOpenerAt)
	);
	if (open) rest.splice(open.start, 1);
	return finish(rest.map((o) => o.text));
}
