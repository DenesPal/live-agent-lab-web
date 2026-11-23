import { describe, expect, it } from 'vitest';
import {
	appendNote,
	estimateTokens,
	MEMORY_TOKEN_BUDGET,
	mergeMemory,
	overBudget
} from '#lib/memory.ts';

describe('estimateTokens', () => {
	it('is zero for blank text and about chars/4 otherwise', () => {
		expect(estimateTokens('  ')).toBe(0);
		expect(estimateTokens('abcd')).toBe(1);
		expect(estimateTokens('abcde')).toBe(2);
	});
});

describe('overBudget', () => {
	it('sums all documents', () => {
		const half = 'x'.repeat(MEMORY_TOKEN_BUDGET * 2);
		expect(overBudget(half, half)).toBe(false);
		expect(overBudget(half, half, 'more')).toBe(true);
	});
});

describe('appendNote', () => {
	it('appends a bullet on its own line', () => {
		expect(appendNote('', 'we use SvelteKit')).toBe('- we use SvelteKit\n');
		expect(appendNote('# Notes\n- a\n\n', 'b')).toBe('# Notes\n- a\n- b\n');
		expect(appendNote('x', '- already a bullet')).toBe('x\n- already a bullet\n');
	});
	it('flattens newlines and ignores blank notes', () => {
		expect(appendNote('', 'one\n two')).toBe('- one two\n');
		expect(appendNote('keep', '   ')).toBe('keep');
	});
});

describe('mergeMemory', () => {
	const base = '- a\n- b\n- c\n- d\n';

	it('applies the rewrite when nobody else changed the document', () => {
		expect(mergeMemory(base, base, '- a\n- B\n- d\n- e\n')).toBe('- a\n- B\n- d\n- e\n');
		expect(mergeMemory('', '', '- x\n')).toBe('- x\n');
		expect(mergeMemory('', '', '')).toBe('');
	});

	it('keeps the current document when the rewrite changed nothing', () => {
		expect(mergeMemory(base, '- a\n- b2\n- d\n', base)).toBe('- a\n- b2\n- d\n');
	});

	it('keeps lines added meanwhile, after the rewrite at the same spot', () => {
		expect(mergeMemory('- a\n', '- a\n- b\n', '- a\n- c\n')).toBe('- a\n- c\n- b\n');
		expect(mergeMemory('- a\n', '- a\n', '- c\n')).toBe('- c\n');
	});

	it('keeps a line edited meanwhile and applies the rewrite elsewhere', () => {
		expect(mergeMemory(base, '- a\n- b edited\n- c\n- d\n', '- a\n- b\n- c\n- D\n- e\n')).toBe(
			'- a\n- b edited\n- c\n- D\n- e\n'
		);
	});

	it('keeps a line deleted meanwhile deleted', () => {
		expect(mergeMemory(base, '- a\n- c\n- d\n', '- a\n- b\n- c\n- d\n- e\n')).toBe(
			'- a\n- c\n- d\n- e\n'
		);
	});

	it('prefers the edit made meanwhile when both changed the same line', () => {
		expect(mergeMemory(base, '- a\n- b mine\n- c\n- d\n', '- a\n- b model\n- c\n- d\n')).toBe(
			'- a\n- b mine\n- c\n- d\n'
		);
		// Deleted meanwhile, reworded by the rewrite: stays deleted.
		expect(mergeMemory(base, '- a\n- c\n- d\n', '- a\n- b model\n- c\n- d\n')).toBe(
			'- a\n- c\n- d\n'
		);
	});

	it('keeps a new line from the rewrite next to a line edited meanwhile', () => {
		expect(mergeMemory(base, '- a\n- b mine\n- c\n- d\n', '- a\n- b\n- new\n- c\n- d\n')).toBe(
			'- a\n- b mine\n- new\n- c\n- d\n'
		);
	});

	it('applies deletions from the rewrite to lines nobody touched', () => {
		expect(mergeMemory(base, '- a\n- b\n- c\n- d\n- late\n', '- a\n- d\n')).toBe(
			'- a\n- d\n- late\n'
		);
	});

	it('adds a line both writers added only once', () => {
		expect(mergeMemory('- a\n', '- a\n- friday\n', '- friday\n- a\n')).toBe('- a\n- friday\n');
	});

	it('keeps blank lines and headings in place', () => {
		const doc = '# Team\n\n- two people\n\n# Stack\n\n- SvelteKit\n';
		expect(mergeMemory(doc, doc.replace('two people', 'three people'), `${doc}- IndexedDB\n`)).toBe(
			'# Team\n\n- three people\n\n# Stack\n\n- SvelteKit\n- IndexedDB\n'
		);
	});

	it('does not bring back a line edited meanwhile when the rewrite moved it', () => {
		expect(mergeMemory(base, '- a\n- b\n- C\n- d\n', '- c\n- a\n- b\n- d\n')).toBe(
			'- a\n- b\n- C\n- d\n'
		);
	});

	it('keeps a moved line once when its old spot was changed meanwhile', () => {
		const b6 = '- b0\n- b1\n- b2\n- b3\n- b4\n- b5\n';
		const out = mergeMemory(
			b6,
			'- e120\n- b2\n- b3\n- b4\n- b5\n',
			'- b2\n- b0\n- b3\n- e121\n- b5\n'
		);
		expect(out.split('\n').filter((l) => l === '- b2')).toHaveLength(1);
		expect(out).toContain('- e120');
		expect(out).toContain('- e121');
		expect(out).not.toContain('- b0');
		expect(out).not.toContain('- b1');
	});

	it('keeps new lines and nearby rewordings when one line in the block was edited meanwhile', () => {
		const five = '- a\n- b\n- c\n- d\n- e\n';
		expect(
			mergeMemory(five, '- a\n- b\n- C2\n- d\n- e\n', '- a\n- B\n- C\n- D\n- new fact\n- e\n')
		).toBe('- a\n- B\n- C2\n- D\n- new fact\n- e\n');
	});

	it('does not bring back a line deleted meanwhile when the rewrite moved it', () => {
		expect(mergeMemory(base, '- a\n- c\n- d\n', '- b\n- a\n- c\n- d\n')).toBe('- a\n- c\n- d\n');
	});

	it('applies a rewording of an untouched line next to a line edited meanwhile', () => {
		expect(
			mergeMemory('- a\n- b\n- c\n', '- a\n- b user\n- c\n', '- a\n- b model\n- c model\n')
		).toBe('- a\n- b user\n- c model\n');
		expect(
			mergeMemory('- a\n- b\n- c\n', '- a\n- b user\n- c\n', '- a\n- b model\n- new\n- c\n')
		).toBe('- a\n- b user\n- new\n- c\n');
	});

	it('keeps every fact when the rewrite reshapes a stretch edited meanwhile', () => {
		// A new bullet before a line edited meanwhile: the new bullet stays, the rewording goes.
		expect(mergeMemory('- x\n- y\n', '- X mine\n- y\n', '- w new\n- x reworded\n- y\n')).toBe(
			'- X mine\n- w new\n- y\n'
		);
		// The rewrite deleted a line and reworded the next: the rewording applies, the deletion doesn't.
		expect(mergeMemory('- x\n- y\n- z\n', '- X mine\n- y\n- z\n', '- y reworded\n- z\n')).toBe(
			'- X mine\n- y reworded\n- z\n'
		);
		// Two bullets merged into one: both originals stay, the merged line is added.
		expect(mergeMemory('- b\n- c\n- d\n', '- b mine\n- c\n- d\n', '- b and c\n- d\n')).toBe(
			'- b mine\n- c\n- b and c\n- d\n'
		);
		// The whole document reworded plus a new bullet: one line edited meanwhile keeps its edit.
		expect(
			mergeMemory(
				'- x one\n- y two\n- z three\n',
				'- x one\n- y mine\n- z three\n',
				'- w\n- x one!\n- y two!\n- z three!\n'
			)
		).toBe('- x one!\n- y mine\n- z three!\n- w\n');
	});

	it('keeps a line moved meanwhile when the rewrite reworded it in place', () => {
		expect(
			mergeMemory('- a\n- b\n- c\n- x\n', '- x\n- a\n- b\n- c\n', '- a\n- b\n- c\n- x reworded\n')
		).toBe('- x\n- a\n- b\n- c\n');
	});

	it('keeps lines swapped meanwhile when the rewrite deleted one of them', () => {
		expect(
			mergeMemory(
				'- a\n- keep 1\n- keep 2\n- b\n',
				'- b\n- keep 1\n- keep 2\n- a\n',
				'- keep 1\n- keep 2\n- b\n'
			)
		).toBe('- b\n- keep 1\n- keep 2\n- a\n');
	});

	it('keeps repeated headings and blank lines the rewrite added', () => {
		const doc = '## A\n### Notes\n- a1\n\n## B\n### Notes\n- b1\n';
		expect(mergeMemory(doc, '## A\n### Notes\n- a1\n', `${doc}\n## C\n### Notes\n- c1\n`)).toBe(
			'## A\n### Notes\n- a1\n\n## C\n### Notes\n- c1\n'
		);
		expect(
			mergeMemory('# P\n\n- a\n', '# P\n\n- a\n\nUser para\n', '# P\n\n- a\n\n## New\n\n- n\n')
		).toBe('# P\n\n- a\n\n## New\n\n- n\n\nUser para\n');
	});

	it('falls back to appending new lines for documents too large to diff', () => {
		const big = Array.from({ length: 2100 }, (_, i) => `- line ${i}`).join('\n');
		const current = big.replace('- line 0\n', '- line zero\n').replace('- line 9\n', '');
		const proposed = Array.from({ length: 2100 }, (_, i) => `- other ${i}`).join('\n');
		const out = mergeMemory(big, current, proposed);
		expect(out.startsWith('- line zero\n- line 1\n')).toBe(true);
		expect(out).not.toContain('- line 9\n');
		expect(out.endsWith('- other 2099\n')).toBe(true);
	});
});
