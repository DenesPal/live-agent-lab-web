import { describe, expect, it } from 'vitest';
import { appendNote, estimateTokens, MEMORY_TOKEN_BUDGET, overBudget } from './memory';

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
