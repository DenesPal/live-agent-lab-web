import { describe, expect, it } from 'vitest';
import { REPLY_LIMIT, replyResult, replyText } from './reasoning-reply';

describe('reasoning replies', () => {
	it('joins the output text and redacts keys before cutting', () => {
		const key = 'sk-' + 'a'.repeat(30);
		const long = `${'x'.repeat(REPLY_LIMIT - 10)} ${key}`;
		const result = replyResult({ content: [{ type: 'output_text', text: long }] });
		const text = replyText(result)!;
		expect(text.length).toBeLessThanOrEqual(REPLY_LIMIT);
		expect(text).toContain('sk-…aaaa');
		expect(text).not.toContain('sk-aaaa');
		expect(
			replyResult({
				content: [
					{ type: 'output_text', text: 'one' },
					{ type: 'output_text', text: 'two' }
				]
			})
		).toEqual({
			text: 'one\ntwo'
		});
	});

	it('cuts a long reply', () => {
		const text = replyText(
			replyResult({ content: [{ type: 'output_text', text: 'y'.repeat(REPLY_LIMIT + 50) }] })
		)!;
		expect(text).toHaveLength(REPLY_LIMIT);
		expect(text.endsWith('…')).toBe(true);
	});

	it('finds no reply in other items', () => {
		expect(replyResult({ role: 'user', content: [{ type: 'output_text', text: 'x' }] })).toBeNull();
		expect(replyResult({ content: [] })).toBeNull();
		expect(replyResult({ content: 'text' })).toBeNull();
		expect(replyResult({ content: [{ type: 'output_text', text: '  ' }] })).toBeNull();
	});

	it('reads stored results defensively', () => {
		expect(replyText({ text: 'hi' })).toBe('hi');
		expect(replyText({ text: ' ' })).toBeUndefined();
		expect(replyText({ text: 3 })).toBeUndefined();
		expect(replyText(['a'])).toBeUndefined();
		expect(replyText(null)).toBeUndefined();
		expect(replyText(undefined)).toBeUndefined();
	});
});
