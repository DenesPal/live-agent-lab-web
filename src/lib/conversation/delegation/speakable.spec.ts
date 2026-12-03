import { describe, expect, it } from 'vitest';
import { clipBytes, speakableLead } from './speakable';

describe('speakableLead', () => {
	it('takes the first paragraph as plain text and notes that more follows', () => {
		const answer =
			'I found **three** open issues, [one is urgent](https://github.com/a/b/issues/1).\n\n- #1 Crash\n- #2 Typo';
		expect(speakableLead(answer)).toEqual({
			lead: 'I found three open issues, one is urgent.',
			more: true
		});
	});

	it('has no more when the answer is one short paragraph', () => {
		expect(speakableLead('Saved to project memory.')).toEqual({
			lead: 'Saved to project memory.',
			more: false
		});
	});

	it('drops bare URLs, code ticks, headings and list markers', () => {
		expect(speakableLead('## Done\n- see https://example.com/x for `foo`').lead).toBe(
			'Done see for foo'
		);
	});

	it('cuts a long lead at a sentence end, else a space, within the limit', () => {
		const sentence = 'This is a sentence about issues. ';
		const long = sentence.repeat(10).trim();
		const cut = speakableLead(long, 100);
		expect(cut.lead.length).toBeLessThanOrEqual(100);
		expect(cut.lead.endsWith('.')).toBe(true);
		expect(cut.more).toBe(true);
		const noStops = speakableLead('word '.repeat(100).trim(), 50);
		expect(noStops.lead.length).toBeLessThanOrEqual(50);
		expect(noStops.lead.endsWith('…')).toBe(true);
	});

	it('is empty for an empty answer', () => {
		expect(speakableLead('  \n\n ')).toEqual({ lead: '', more: false });
	});
});

describe('clipBytes', () => {
	it('leaves short text alone and cuts long text by UTF-8 bytes on a character boundary', () => {
		expect(clipBytes('short', 100)).toBe('short');
		const cjk = clipBytes('日本語'.repeat(400), 1500);
		expect(new TextEncoder().encode(cjk).length).toBeLessThanOrEqual(1500);
		expect(cjk.endsWith('…')).toBe(true);
		expect(cjk).not.toContain('\uFFFD');
	});
});
