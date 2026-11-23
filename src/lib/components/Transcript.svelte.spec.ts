import { fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
			// An update that doesn't change the height (a tool call finishing) must not re-pin...
			await rerender({
				fragments: [said('Hello there')],
				toolCalls: [call({ status: 'done' })],
				live: true
			});
			expect(jump()).not.toBeNull();
			// ...so the next words don't move the view.
			await grow('Hello there, friend');
			expect(scroller.scrollTop).toBe(390);
		});

		describe('resuming at the bottom', () => {
			// Input and the scroll it causes must land within the intent window, whatever the CI load.
			beforeEach(() => vi.useFakeTimers({ toFake: ['performance'] }));
			afterEach(() => vi.useRealTimers());

			/** Reader scrolls up, then text arrives, then they scroll down to just above the bottom. */
			async function readBackThenReturn(
				scroller: HTMLElement,
				grow: (t: string) => Promise<void>,
				input: () => Promise<unknown>
			) {
				scroller.scrollTop = 200;
				await fireEvent.scroll(scroller);
				expect(jump()).not.toBeNull();
				// More text arrives while they read: the content height changes between scroll events.
				await grow('Hello there, friend');
				await input();
				scroller.scrollTop = 585; // within the slack of the bottom (700 - 100 = 600)
				await fireEvent.scroll(scroller);
			}

			it('follows again after a wheel scroll down that ends near the bottom after growth', async () => {
				const { scroller, grow } = await liveTranscript();
				await readBackThenReturn(scroller, grow, () => fireEvent.wheel(scroller, { deltaY: 80 }));
				expect(jump()).toBeNull();
				await grow('Hello there, friend, and more');
				expect(scroller.scrollTop).toBe(800);
			});

			it('follows again after a keyboard scroll down', async () => {
				const { scroller, grow } = await liveTranscript();
				await readBackThenReturn(scroller, grow, () =>
					fireEvent.keyDown(scroller, { key: 'PageDown' })
				);
				expect(jump()).toBeNull();
			});

			it('follows again after a touch scroll, including its momentum', async () => {
				const { scroller, grow } = await liveTranscript();
				await readBackThenReturn(scroller, grow, async () => {
					await fireEvent.touchStart(scroller);
					await fireEvent.touchEnd(scroller);
					vi.advanceTimersByTime(600); // still coasting
				});
				expect(jump()).toBeNull();
			});

			it('follows again after dragging the scrollbar', async () => {
				const { scroller, grow } = await liveTranscript();
				try {
					await readBackThenReturn(scroller, grow, async () => {
						await fireEvent.pointerDown(scroller, { pointerType: 'mouse' });
					});
					expect(jump()).toBeNull();
				} finally {
					await fireEvent.pointerUp(window);
				}
			});

			it('stops counting a scrollbar drag whose pointerup never came', async () => {
				const { scroller, grow } = await liveTranscript();
				await fireEvent.pointerDown(scroller, { pointerType: 'mouse' });
				await fireEvent.pointerMove(window, { buttons: 0 });
				vi.advanceTimersByTime(5000);
				await readBackThenReturn(scroller, grow, async () => {});
				expect(jump()).not.toBeNull();
			});

			it('keeps a touch going while another finger is down, and ends it with a lost node', async () => {
				const { scroller, grow } = await liveTranscript();
				await readBackThenReturn(scroller, grow, async () => {
					await fireEvent.touchStart(scroller);
					await fireEvent.touchEnd(window, { touches: [{ identifier: 2 }] });
					vi.advanceTimersByTime(5000);
				});
				expect(jump()).toBeNull();
				// The last finger lifts away from the region (its node left the page): still ends.
				await fireEvent.touchEnd(window);
				vi.advanceTimersByTime(5000);
				scroller.scrollTop = 300;
				await fireEvent.scroll(scroller);
				await grow('Hello there, friend, and more');
				scroller.scrollTop = 785; // 15px from the bottom of the grown content
				await fireEvent.scroll(scroller);
				expect(jump()).not.toBeNull();
			});

			it('ends a touch whose node left the page before the finger lifted', async () => {
				const { scroller, grow } = await liveTranscript();
				const card = document.createElement('div');
				scroller.append(card);
				await fireEvent.touchStart(card);
				card.remove(); // a card re-rendered: its touchend can't bubble to the window any more
				await fireEvent.touchEnd(card);
				vi.advanceTimersByTime(5000);
				await readBackThenReturn(scroller, grow, async () => {});
				expect(jump()).not.toBeNull();
			});

			it('ends a touch of two fingers on a node that left the page, at the last release', async () => {
				const { scroller, grow } = await liveTranscript();
				const card = document.createElement('div');
				scroller.append(card);
				await fireEvent.touchStart(card, { touches: [{ clientY: 50 }] });
				await fireEvent.touchStart(card, { touches: [{ clientY: 50 }, { clientY: 60 }] });
				card.remove();
				// One finger lifts (another is still down on the node), then the last one.
				await fireEvent.touchEnd(card, {
					touches: [{ identifier: 2 }],
					targetTouches: [{ identifier: 2 }]
				});
				await fireEvent.touchEnd(card);
				vi.advanceTimersByTime(5000);
				await readBackThenReturn(scroller, grow, async () => {});
				expect(jump()).not.toBeNull();
			});

			it('does not resume after a touch flick up, momentum included', async () => {
				const { scroller, grow } = await liveTranscript();
				await readBackThenReturn(scroller, grow, async () => {
					await fireEvent.touchStart(scroller, { touches: [{ clientY: 100 }] });
					await fireEvent.touchMove(scroller, { touches: [{ clientY: 160 }] }); // finger down
					await fireEvent.touchEnd(scroller);
					vi.advanceTimersByTime(300);
				});
				expect(jump()).not.toBeNull();
			});

			it('keeps the direction of a flick up when a second finger lands', async () => {
				const { scroller, grow } = await liveTranscript();
				await readBackThenReturn(scroller, grow, async () => {
					await fireEvent.touchStart(scroller, { touches: [{ identifier: 1, clientY: 100 }] });
					await fireEvent.touchMove(scroller, { touches: [{ identifier: 1, clientY: 160 }] });
					await fireEvent.touchStart(scroller, {
						touches: [
							{ identifier: 1, clientY: 160 },
							{ identifier: 2, clientY: 20 }
						]
					});
					await fireEvent.touchEnd(scroller);
					vi.advanceTimersByTime(300);
				});
				expect(jump()).not.toBeNull();
			});

			it('follows the remaining finger after the tracked one lifts', async () => {
				const { scroller, grow } = await liveTranscript();
				await readBackThenReturn(scroller, grow, async () => {
					const both = [
						{ identifier: 1, clientY: 100 },
						{ identifier: 2, clientY: 100 }
					];
					await fireEvent.touchStart(scroller, { touches: [both[0]] });
					await fireEvent.touchStart(scroller, { touches: both });
					// The first finger lifts; the second now moves up the screen (content down).
					await fireEvent.touchEnd(scroller, { touches: [both[1]] });
					await fireEvent.touchMove(scroller, { touches: [{ identifier: 2, clientY: 40 }] });
					await fireEvent.touchEnd(scroller);
					vi.advanceTimersByTime(300);
				});
				expect(jump()).toBeNull();
			});

			it('does not resume right after a scrollbar drag up', async () => {
				const { scroller, grow } = await liveTranscript();
				await fireEvent.pointerDown(scroller, { pointerType: 'mouse' });
				scroller.scrollTop = 200;
				await fireEvent.scroll(scroller); // dragged up
				await fireEvent.pointerUp(window);
				await grow('Hello there, friend');
				// Layout (scroll anchoring) moves the position down to within the slack: not the reader.
				scroller.scrollTop = 585;
				await fireEvent.scroll(scroller);
				expect(jump()).not.toBeNull();
			});

			it('does not resume on layout movement right after the reader scrolled up', async () => {
				const { scroller, grow } = await liveTranscript();
				await readBackThenReturn(scroller, grow, () => fireEvent.wheel(scroller, { deltaY: -40 }));
				expect(jump()).not.toBeNull();
			});

			it('does not resume on layout movement right after an up key', async () => {
				const { scroller, grow } = await liveTranscript();
				await readBackThenReturn(scroller, grow, async () => {
					await fireEvent.keyDown(scroller, { key: 'PageDown' });
					await fireEvent.keyDown(scroller, { key: 'PageUp' });
				});
				expect(jump()).not.toBeNull();
			});

			it('counts a scroll key pressed on a focused link', async () => {
				const { scroller, grow } = await liveTranscript();
				const link = document.createElement('a');
				scroller.append(link);
				await readBackThenReturn(scroller, grow, () =>
					fireEvent.keyDown(link, { key: 'PageDown' })
				);
				expect(jump()).toBeNull();
			});

			it('ignores a scroll that follows no input from the reader after growth', async () => {
				const { scroller, grow } = await liveTranscript();
				await readBackThenReturn(scroller, grow, async () => {
					await fireEvent.wheel(scroller, { deltaY: 80 });
					vi.advanceTimersByTime(5000); // long over: what moves the view now is layout
				});
				expect(jump()).not.toBeNull();
				await grow('Hello there, friend, and more');
				expect(scroller.scrollTop).toBe(585);
			});

			it('does not treat keys typed elsewhere as scrolling', async () => {
				const { scroller, grow } = await liveTranscript();
				const field = document.createElement('input');
				scroller.append(field);
				await readBackThenReturn(scroller, grow, () => fireEvent.keyDown(field, { key: ' ' }));
				expect(jump()).not.toBeNull();
			});

			it('stays unpinned when the reader scrolls up during momentum near the bottom', async () => {
				const { scroller, grow } = await liveTranscript();
				await readBackThenReturn(scroller, grow, () => fireEvent.wheel(scroller, { deltaY: 80 }));
				expect(jump()).toBeNull();
				scroller.scrollTop = 450;
				await fireEvent.scroll(scroller);
				expect(jump()).not.toBeNull();
			});
		});

		describe('jump button', () => {
			it('is the blue accent and sits half its width further left', async () => {
				const { scroller } = await liveTranscript();
				scroller.scrollTop = 0;
				await fireEvent.scroll(scroller);
				const button = jump()!;
				expect(button.classList).toContain('bg-primary');
				expect(button.classList).toContain('text-primary-foreground');
				// size-9 is 36px wide: 12px from the edge plus its 18px radius.
				expect(button.classList).toContain('right-7.5');
				expect(button.classList).toContain('size-9');
			});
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
