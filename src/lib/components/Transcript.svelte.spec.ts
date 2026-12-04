import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import type { TranscriptFragment } from '#lib/store/index.ts';
import Transcript from './Transcript.svelte';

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
function fakeGeometry(el: HTMLElement, height: () => number, view: () => number = () => 100) {
	let top = 0;
	let bounce: number | undefined;
	Object.defineProperties(el, {
		clientHeight: { configurable: true, get: view },
		scrollHeight: { configurable: true, get: height },
		scrollTop: {
			configurable: true,
			get: () => bounce ?? Math.max(0, Math.min(top, height() - view())),
			set: (v: number) => (top = Math.max(0, Math.min(v, height() - view())))
		}
	});
	/** Safari's overscroll: report a position past the end, as during a bounce (undefined ends it). */
	return (v: number | undefined) => (bounce = v);
}

describe('Transcript', () => {
	it('lists what was said, speaker by speaker, and nothing else', () => {
		const { container } = render(Transcript, {
			fragments: [
				{ ...said('Hi', 0), speaker: 'user' },
				{ ...said('Hello', 1), speaker: 'assistant' }
			]
		});
		expect(
			[...container.querySelectorAll('p')].map((p) => p.textContent?.replace(/\s+/g, ' ').trim())
		).toEqual(['You Hi', 'Colleague Hello']);
	});

	it('calls the assistant by the label it is given, and the user “You”', () => {
		const { container } = render(Transcript, {
			fragments: [{ ...said('Hi', 0), speaker: 'user' }, said('Hello', 1)],
			assistantLabel: 'Lecturer'
		});
		expect(
			[...container.querySelectorAll('p')].map((p) => p.textContent?.replace(/\s+/g, ' ').trim())
		).toEqual(['You Hi', 'Lecturer Hello']);
	});

	it('reads an answer a tool call split as one answer', () => {
		const { container } = render(Transcript, {
			fragments: [
				{ ...said('Hi', 0), speaker: 'user' },
				said('Let me look.', 1),
				said('Found it.', 2)
			]
		});
		expect(
			[...container.querySelectorAll('p')].map((p) => p.textContent?.replace(/\s+/g, ' ').trim())
		).toEqual(['You Hi', 'Colleague Let me look. Found it.']);
	});

	it('says what is missing when nothing was said', async () => {
		const view = render(Transcript, { fragments: [] });
		expect(view.container.querySelector('.empty')?.textContent).toBe('No transcript.');
		await view.rerender({ fragments: [], live: true });
		expect(view.container.querySelector('.empty')?.textContent).toBe('Listening… say something.');
		await view.rerender({ fragments: [], live: true, muted: true });
		expect(view.container.querySelector('.empty')?.textContent).toContain('Microphone muted');
	});

	describe('scrolling', () => {
		const jump = () => screen.queryByRole('button', { name: 'Jump to latest' });

		async function liveTranscript() {
			let height = 500;
			let viewHeight = 100;
			const view = render(Transcript, { fragments: [said('Hello')], live: true });
			const scroller = view.container.querySelector<HTMLElement>('[aria-live]')!;
			const bounce = fakeGeometry(
				scroller,
				() => height,
				() => viewHeight
			);
			// More text arrives; the view follows it to the bottom.
			await view.rerender({ fragments: [said('Hello there')], live: true });
			return {
				...view,
				scroller,
				bounce,
				/** Content height changes from layout alone, e.g. text wrapping in a narrower window. */
				reflow: (h: number) => (height = h),
				/** The view gets taller or shorter, e.g. a panel above closes or opens. */
				resizeView: (h: number) => (viewHeight = h),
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

		it('leaves the bottom on a small scroll up', async () => {
			const { scroller, grow } = await liveTranscript();
			scroller.scrollTop = 390;
			await fireEvent.scroll(scroller);
			await grow('Hello there, friend');
			expect(scroller.scrollTop).toBe(390);
			expect(jump()).not.toBeNull();
		});

		it('stays unpinned after a small scroll up while text keeps arriving', async () => {
			const { scroller, rerender, grow } = await liveTranscript();
			scroller.scrollTop = 390;
			await fireEvent.scroll(scroller);
			// An update that doesn't change the height (the same text again) must not re-pin...
			await rerender({ fragments: [said('Hello there')], live: true });
			expect(jump()).not.toBeNull();
			// ...so the next words don't move the view.
			await grow('Hello there, friend');
			expect(scroller.scrollTop).toBe(390);
		});

		it('can be reached with Tab', async () => {
			const { scroller } = await liveTranscript();
			expect(scroller.tabIndex).toBe(0);
		});

		it('leaves the bottom on one-pixel scroll steps up', async () => {
			const { scroller, grow } = await liveTranscript();
			for (const top of [399, 398, 397]) {
				scroller.scrollTop = top;
				await fireEvent.scroll(scroller);
			}
			expect(jump()).not.toBeNull();
			await grow('Hello there, friend');
			expect(scroller.scrollTop).toBe(397);
		});

		it('stays unpinned when the browser moves the position after text above grew', async () => {
			const { scroller, reflow, grow } = await liveTranscript();
			scroller.scrollTop = 390;
			await fireEvent.scroll(scroller);
			// Text above the reader grows by 20px; scroll anchoring keeps their line in place.
			reflow(520);
			scroller.scrollTop = 410;
			await fireEvent.scroll(scroller);
			expect(jump()).not.toBeNull();
			await grow('Hello there, friend');
			expect(scroller.scrollTop).toBe(410);
		});

		it('leaves the bottom on a single pixel up from the very bottom', async () => {
			const { scroller, grow } = await liveTranscript();
			scroller.scrollTop = 399;
			await fireEvent.scroll(scroller);
			await grow('Hello there, friend');
			expect(scroller.scrollTop).toBe(399);
			expect(jump()).not.toBeNull();
		});

		it('keeps following when a taller view clamps the position up', async () => {
			const { scroller, resizeView, grow } = await liveTranscript();
			// A panel above closes: the view grows by 50px and the browser clamps the position.
			resizeView(150);
			expect(scroller.scrollTop).toBe(350);
			await fireEvent.scroll(scroller);
			expect(jump()).toBeNull();
			await grow('Hello there, friend');
			expect(scroller.scrollTop).toBe(550);
		});

		it('keeps following through an overscroll bounce at the bottom', async () => {
			const { scroller, bounce, grow } = await liveTranscript();
			for (const top of [420, 410, undefined]) {
				bounce(top);
				await fireEvent.scroll(scroller);
			}
			expect(jump()).toBeNull();
			await grow('Hello there, friend');
			expect(scroller.scrollTop).toBe(600);
		});

		it('stays unpinned on a sideways scroll near the bottom', async () => {
			const { scroller, grow } = await liveTranscript();
			scroller.scrollTop = 390;
			await fireEvent.scroll(scroller);
			// A long link scrolled sideways: a scroll event with the same vertical position.
			await fireEvent.scroll(scroller);
			expect(jump()).not.toBeNull();
			await grow('Hello there, friend');
			expect(scroller.scrollTop).toBe(390);
		});

		it('leaves the bottom on a wheel turn up, before the scroll lands', async () => {
			const { scroller, grow } = await liveTranscript();
			await fireEvent.wheel(scroller, { deltaY: -40 });
			await grow('Hello there, friend');
			expect(scroller.scrollTop).toBe(400);
			expect(jump()).not.toBeNull();
		});

		it('moves focus to the transcript when the jump button goes away', async () => {
			const { scroller } = await liveTranscript();
			scroller.scrollTop = 0;
			await fireEvent.scroll(scroller);
			jump()!.focus();
			await fireEvent.click(jump()!);
			expect(document.activeElement).toBe(scroller);
		});

		it('hides the jump button once the reader scrolls back down', async () => {
			const { scroller } = await liveTranscript();
			scroller.scrollTop = 0;
			await fireEvent.scroll(scroller);
			expect(jump()).not.toBeNull();
			scroller.scrollTop = 380; // scrolling down to within the slack of the bottom
			await fireEvent.scroll(scroller);
			expect(jump()).toBeNull();
		});

		it('keeps following when a reflow moves the position down without the reader', async () => {
			const { scroller, reflow, grow } = await liveTranscript();
			// Text wraps in a narrower window; scroll anchoring moves the position down, short of
			// the new bottom.
			reflow(900);
			scroller.scrollTop = 600;
			await fireEvent.scroll(scroller);
			expect(jump()).toBeNull();
			await grow('Hello there, friend');
			expect(scroller.scrollTop).toBe(1000);
		});

		it('stays at the bottom when the layout changes without a scroll event', async () => {
			const callbacks: (() => void)[] = [];
			vi.stubGlobal(
				'ResizeObserver',
				class {
					constructor(cb: () => void) {
						callbacks.push(cb);
					}
					observe() {}
					disconnect() {}
				}
			);
			try {
				const { scroller, reflow } = await liveTranscript();
				// The text wraps in a narrower window: the bottom moves out of sight, and no scroll fires.
				reflow(600);
				callbacks.forEach((cb) => cb());
				expect(scroller.scrollTop).toBe(500);
				expect(jump()).toBeNull();
			} finally {
				vi.unstubAllGlobals();
			}
		});

		it('can open a past conversation at its end for reading back', () => {
			const set = vi.spyOn(Element.prototype, 'scrollTop', 'set');
			vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(500);
			try {
				render(Transcript, { fragments: [said('Hello')], startAtEnd: true });
				expect(set).toHaveBeenCalledWith(500);
			} finally {
				vi.restoreAllMocks();
			}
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
