import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import type { ToolCall, TranscriptFragment } from '#lib/store/index.ts';
import Transcript from './Transcript.svelte';

function call(fields: Partial<ToolCall>): ToolCall {
	return {
		conversationId: 'c1',
		callId: 'x',
		name: 'web_search',
		kind: 'builtin',
		args: {},
		status: 'done',
		label: 'Searched the web',
		startMs: 0,
		...fields
	};
}

function said(text: string, seq = 0): TranscriptFragment {
	return {
		conversationId: 'c1',
		seq,
		speaker: 'assistant',
		startMs: seq,
		endMs: seq,
		text
	};
}

/** jsdom has no layout: give the scroller a 100px view over `height()` px of content. */
function fakeGeometry(el: HTMLElement, height: () => number) {
	let top = 0;
	Object.defineProperties(el, {
		clientHeight: { configurable: true, get: () => 100 },
		scrollHeight: { configurable: true, get: height },
		scrollTop: {
			configurable: true,
			get: () => top,
			set: (v: number) => (top = Math.max(0, Math.min(v, height() - 100)))
		}
	});
}

describe('Transcript', () => {
	it('shows web sources as safe external links', () => {
		const { container } = render(Transcript, {
			fragments: [],
			toolCalls: [
				call({
					callId: 'a',
					name: 'web_search.sources',
					label: 'Sources',
					result: {
						sources: [
							{ url: 'https://svelte.dev/blog', title: 'Svelte blog' },
							{ url: 'https://example.com/a' },
							{ url: 'javascript:alert(1)' }
						]
					}
				})
			]
		});
		const line = container.querySelector('.activity');
		const links = [...(line?.querySelectorAll('a') ?? [])];
		expect(links.map((a) => [a.textContent?.trim(), a.getAttribute('href')])).toEqual([
			['Svelte blog', 'https://svelte.dev/blog'],
			['example.com', 'https://example.com/a']
		]);
		expect(links.every((a) => a.target === '_blank' && a.rel === 'noopener noreferrer')).toBe(true);
		expect(line?.textContent?.replace(/\s+/g, ' ')).toContain('Sources: Svelte blog · example.com');
	});

	it('shows no links for other tools', () => {
		const { container } = render(Transcript, {
			fragments: [],
			toolCalls: [
				call({
					kind: 'function',
					name: 'save_memory',
					label: 'Saved',
					result: { sources: [{ url: 'https://a.example/' }] }
				})
			]
		});
		expect(container.querySelectorAll('a')).toHaveLength(0);
	});

	describe('scrolling', () => {
		const jump = () => screen.queryByRole('button', { name: 'Jump to latest' });

		async function liveTranscript() {
			let height = 500;
			const view = render(Transcript, { fragments: [said('Hello')], live: true });
			const scroller = view.container.querySelector<HTMLElement>('[aria-live]')!;
			fakeGeometry(scroller, () => height);
			// More text arrives; the view follows it to the bottom.
			await view.rerender({ fragments: [said('Hello there')], live: true });
			return {
				...view,
				scroller,
				grow: async (text: string) => {
					height += 200;
					await view.rerender({ fragments: [said(text)], live: true });
				}
			};
		}

		it('follows new text while at the bottom, without a jump button', async () => {
			const { scroller, grow } = await liveTranscript();
			expect(scroller.scrollTop).toBe(400);
			await grow('Hello there, friend');
			expect(scroller.scrollTop).toBe(600);
			expect(jump()).toBeNull();
		});

		it('keeps the place of a reader who scrolled up, and offers a jump back', async () => {
			const { scroller, grow } = await liveTranscript();
			scroller.scrollTop = 120;
			await fireEvent.scroll(scroller);
			await grow('Hello there, friend');
			expect(scroller.scrollTop).toBe(120);
			expect(jump()).not.toBeNull();

			await fireEvent.click(jump()!);
			expect(scroller.scrollTop).toBe(600);
			expect(jump()).toBeNull();
			// Back at the bottom, it follows again.
			await grow('Hello there, friend, and more');
			expect(scroller.scrollTop).toBe(800);
		});

		it('hides the jump button once the reader scrolls back down', async () => {
			const { scroller } = await liveTranscript();
			scroller.scrollTop = 0;
			await fireEvent.scroll(scroller);
			expect(jump()).not.toBeNull();
			scroller.scrollTop = 390; // within the slack of the bottom
			await fireEvent.scroll(scroller);
			expect(jump()).toBeNull();
		});

		it('offers the jump on a long past conversation opened at the top', async () => {
			const view = render(Transcript, { fragments: [said('Hello')] });
			const scroller = view.container.querySelector<HTMLElement>('[aria-live]')!;
			fakeGeometry(scroller, () => 500);
			await view.rerender({ fragments: [said('Hello'), said('Later', 1)] });
			expect(scroller.scrollTop).toBe(0);
			expect(jump()).not.toBeNull();
		});
	});
});
