import { fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IssueCard, IssueDraft, ToolCall } from '#lib/store/index.ts';
import WorkPanel from './WorkPanel.svelte';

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

const reply = (id: string, text: string, startMs = 0) =>
	call({
		callId: `${id}.reply`,
		name: 'reasoning.reply',
		label: 'Reasoning model replied',
		result: { text },
		startMs
	});

const draft = (over: Partial<IssueDraft> = {}): IssueDraft => ({
	conversationId: 'c1',
	id: 'D1',
	repo: 'o/r',
	title: 'Add export',
	body: 'Body',
	labels: [],
	status: 'draft',
	atMs: 0,
	...over
});

const issue = (over: Partial<IssueCard> = {}): IssueCard => ({
	conversationId: 'c1',
	id: 'I1',
	repo: 'o/r',
	number: 3,
	url: 'https://github.com/o/r/issues/3',
	title: 'Login',
	body: '',
	labels: [],
	state: 'open',
	origin: 'read',
	assignees: [],
	atMs: 0,
	...over
});

describe('WorkPanel', () => {
	it('contains its screen-reader text so the page behind it never scrolls (#114)', () => {
		// jsdom has no layout, so this pins the cause: the scrolling region is the containing block of
		// the absolutely positioned `sr-only` status text inside it. Otherwise that text escapes the
		// region's clipping and lets the page behind it scroll.
		const { container } = render(WorkPanel, { toolCalls: [call({ callId: 'a' })] });
		const region = container.querySelector<HTMLElement>('[role="region"]')!;
		expect(region.querySelector('.sr-only')).not.toBeNull();
		expect(region.classList.contains('relative')).toBe(true);
	});

	it('shows web sources as safe external links', () => {
		const { container } = render(WorkPanel, {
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
		const { container } = render(WorkPanel, {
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

	it('shows a call with its label, status and tool name', () => {
		const { container } = render(WorkPanel, {
			toolCalls: [
				call({ callId: 'a', kind: 'function', name: 'save_memory', label: 'Saved to memory' }),
				call({
					callId: 'b',
					kind: 'mcp',
					name: 'github.get_issue',
					label: 'github.get_issue…',
					status: 'running',
					startMs: 1
				}),
				call({
					callId: 'c',
					kind: 'mcp',
					name: 'github.list_issues',
					label: 'github.list_issues',
					status: 'error',
					error: 'Not found',
					startMs: 2
				})
			]
		});
		const lines = [...container.querySelectorAll('.activity')];
		expect(
			lines.map((l) => l.className.includes('running') || l.className.includes('error'))
		).toEqual([false, true, true]);
		expect(lines[0].textContent?.replace(/\s+/g, ' ').trim()).toBe(
			'Done: Saved to memory save_memory'
		);
		expect(lines[1].textContent?.replace(/\s+/g, ' ').trim()).toBe(
			'Running: github.get_issue… github.get_issue'
		);
		expect(lines[2].textContent?.replace(/\s+/g, ' ').trim()).toBe(
			'Failed: github.list_issues: Not found github.list_issues'
		);
	});

	it('shows the reasoning model’s answer as markdown, in order with the work', () => {
		const { container } = render(WorkPanel, {
			toolCalls: [
				call({ callId: 'a', label: 'Searched the web', startMs: 1 }),
				reply('m1', 'Here is **the** answer.\n\n- one\n- two', 2),
				reply('m2', '   ', 3),
				call({ callId: 'b', label: 'Later', startMs: 4 })
			],
			drafts: [draft({ atMs: 3 })],
			issueCards: [issue({ atMs: 5 })]
		});
		const answer = container.querySelector('.reply');
		expect(answer?.querySelector('strong')?.textContent).toBe('the');
		expect(answer?.querySelectorAll('li')).toHaveLength(2);
		expect(screen.getByRole('article', { name: "Reasoning model's answer" })).toBe(answer);
		// Blank replies are left out; everything else is in time order.
		expect(
			[...container.querySelectorAll<HTMLElement>('[data-entry]')].map((e) => e.dataset.entry)
		).toEqual(['ta', 'tm1.reply', 'dD1', 'tb', 'iI1']);
	});

	it('renders ordered lists, links, code and headings in an answer (#116)', () => {
		const { container } = render(WorkPanel, {
			toolCalls: [
				reply(
					'm',
					[
						'Two options.',
						'',
						'## Plan',
						'',
						'1. Cut **export**',
						'2. Ship [the docs](https://example.com/docs)',
						'',
						'Use `npm test`:',
						'',
						'```',
						'npm test',
						'```',
						'',
						'| a | b |',
						'|---|---|',
						'| 1 | 2 |'
					].join('\n')
				)
			]
		});
		const answer = container.querySelector('.reply');
		expect(answer?.querySelector('h2')?.textContent).toBe('Plan');
		expect(
			[...(answer?.querySelectorAll('ol > li') ?? [])].map((li) => li.textContent?.trim())
		).toEqual(['Cut export', 'Ship the docs']);
		const link = answer?.querySelector('a');
		expect(link?.getAttribute('href')).toBe('https://example.com/docs');
		expect(link?.getAttribute('target')).toBe('_blank');
		expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
		expect(answer?.querySelector('p code')?.textContent).toBe('npm test');
		expect(answer?.querySelector('pre code')?.textContent?.trim()).toBe('npm test');
		expect(answer?.querySelectorAll('td')).toHaveLength(2);
	});

	it('keeps a single line break inside a paragraph (#116)', () => {
		const { container } = render(WorkPanel, {
			toolCalls: [reply('m', 'First line\nSecond line')]
		});
		const answer = container.querySelector('.reply');
		expect(answer?.querySelectorAll('p')).toHaveLength(1);
		expect(answer?.querySelector('p br')).not.toBeNull();
		expect(answer?.textContent).toContain('First line');
		expect(answer?.textContent).toContain('Second line');
	});

	it('keeps injected markup in an answer inert', () => {
		const { container } = render(WorkPanel, {
			toolCalls: [
				reply('m', '<script>alert(1)</script> [x](javascript:alert(1)) <img src=x onerror=1>')
			]
		});
		expect(container.querySelector('.reply script, .reply img')).toBeNull();
		expect(container.querySelectorAll('.reply a')).toHaveLength(0);
	});

	it('shows the files the user sent as chips with their names and sizes (#133)', () => {
		const { container } = render(WorkPanel, {
			toolCalls: [
				call({
					callId: 'user-input-1',
					name: 'user.input',
					kind: 'function',
					label: 'You sent 3 files',
					args: {
						text: '',
						images: [],
						files: [
							{ name: 'spec.pdf', size: 52_000, kind: 'pdf' },
							{ name: 'notes.md', size: 640, kind: 'text' },
							{ name: 'b.xlsx', size: 4, kind: 'other' }
						]
					},
					startMs: 10
				})
			]
		});
		const chips = [...container.querySelectorAll('.sent li')].map((li) =>
			(li.textContent ?? '').replace(/\s+/g, ' ').trim()
		);
		expect(chips).toEqual(['spec.pdf PDF · 52 KB', 'notes.md Text · 640 B', 'b.xlsx File · 4 B']);
		expect(container.querySelector('.sent')!.getAttribute('aria-label')).toBe('You sent 3 files');
	});

	it('shows what the user typed and pasted as plain text with image previews (#117)', () => {
		const thumb = 'data:image/jpeg;base64,QQ==';
		const { container } = render(WorkPanel, {
			toolCalls: [
				reply('m', 'Answer', 20),
				call({
					callId: 'user-input-1',
					name: 'user.input',
					kind: 'function',
					label: 'You sent text and 2 images',
					args: {
						text: 'line one\n<b>not bold</b>',
						images: [
							{ name: 'a.png', thumb },
							{ name: 'b.png', thumb }
						]
					},
					startMs: 10
				})
			]
		});
		const sent = container.querySelector('.sent')!;
		expect(sent.getAttribute('aria-label')).toBe('You sent text and 2 images');
		expect(sent.querySelector('p')!.textContent).toBe('line one\n<b>not bold</b>');
		expect(sent.querySelector('b')).toBeNull();
		expect([...sent.querySelectorAll('img')].map((i) => i.getAttribute('alt'))).toEqual([
			'a.png',
			'b.png'
		]);
		// In time order, before the answer it led to; no activity line of its own.
		const entries = [...container.querySelectorAll('[data-entry]')].map(
			(e) => e.firstElementChild?.className
		);
		expect(entries[0]).toContain('sent');
		expect(entries[1]).toContain('reply');
		expect(container.querySelector('.activity')).toBeNull();
	});

	it('says what shows up here, live or past', async () => {
		const view = render(WorkPanel, {});
		expect(view.container.querySelector('.empty')?.textContent).toContain('No tool calls');
		await view.rerender({ live: true });
		expect(view.container.querySelector('.empty')?.textContent).toContain('show up here');
	});

	describe('scrolling', () => {
		afterEach(() => vi.restoreAllMocks());

		const more = (n: number) =>
			Array.from({ length: n }, (_, i) => call({ callId: `c${i}`, startMs: i }));
		const newItem = () => screen.queryByRole('button', { name: /new (item|items)$/ });

		/**
		 * jsdom has no layout: a 100px view over stacked items of `heights[key]` (default 60px), with
		 * the browser's clamping of the scroll position.
		 */
		function fakeLayout(scroller: HTMLElement, heights: Record<string, number> = {}) {
			const keys = () => [...scroller.children].map((el) => (el as HTMLElement).dataset.entry!);
			const height = (key: string) => heights[key] ?? 60;
			const total = () => keys().reduce((n, k) => n + height(k), 0);
			let top = 0;
			Object.defineProperties(scroller, {
				clientHeight: { configurable: true, get: () => 100 },
				scrollHeight: { configurable: true, get: total },
				scrollTop: {
					configurable: true,
					get: () => Math.max(0, Math.min(top, total() - 100)),
					set: (v: number) => (top = v)
				}
			});
			vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
				this: Element
			) {
				const rect = (t: number, h: number) =>
					({
						top: t,
						bottom: t + h,
						height: h,
						left: 0,
						right: 0,
						width: 0,
						x: 0,
						y: t
					}) as DOMRect;
				if (this === scroller) return rect(0, 100);
				const key = (this as HTMLElement).dataset?.entry;
				if (!key) return rect(0, 0);
				const before = keys()
					.slice(0, keys().indexOf(key))
					.reduce((n, k) => n + height(k), 0);
				return rect(before - scroller.scrollTop, height(key));
			});
		}

		function panel(n: number, live = true) {
			const view = render(WorkPanel, { toolCalls: more(n), live });
			const scroller = view.container.querySelector<HTMLElement>('[role="region"]')!;
			return { ...view, scroller };
		}

		it('opens a conversation in progress at the latest item, a past one at the top', () => {
			vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(500);
			const set = vi.spyOn(Element.prototype, 'scrollTop', 'set');
			render(WorkPanel, { toolCalls: more(5), live: true });
			expect(set).toHaveBeenCalledWith(500);
			set.mockClear();
			render(WorkPanel, { toolCalls: more(5) });
			expect(set).toHaveBeenCalledTimes(1);
			expect(set).toHaveBeenCalledWith(0);
		});

		it('follows a new item while the reader is at the latest one', async () => {
			const { scroller, rerender } = panel(5);
			fakeLayout(scroller);
			scroller.scrollTop = 200; // the bottom of 300px of items
			await rerender({ toolCalls: more(6), live: true });
			expect(scroller.scrollTop).toBe(260);
			expect(newItem()).toBeNull();
		});

		it('leaves a reader who scrolled away where they are, and offers the new item', async () => {
			const { scroller, rerender } = panel(5);
			fakeLayout(scroller);
			scroller.scrollTop = 0;
			await rerender({ toolCalls: more(6), live: true });
			expect(scroller.scrollTop).toBe(0);
			expect(newItem()?.textContent?.trim()).toBe('1 new');

			await rerender({ toolCalls: more(8), live: true });
			expect(scroller.scrollTop).toBe(0);
			expect(newItem()?.textContent?.trim()).toBe('3 new');

			// The button goes to the first item they missed.
			await fireEvent.click(newItem()!);
			expect(scroller.scrollTop).toBe(300 - 8);
			expect(newItem()).toBeNull();
		});

		it('clears the offer when the reader scrolls to the latest item themselves', async () => {
			const { scroller, rerender } = panel(5);
			fakeLayout(scroller);
			scroller.scrollTop = 0;
			await rerender({ toolCalls: more(6), live: true });
			expect(newItem()).not.toBeNull();
			scroller.scrollTop = 260;
			await fireEvent.scroll(scroller);
			expect(newItem()).toBeNull();
		});

		it('shows the top of a new item that is taller than the view', async () => {
			const { scroller, rerender } = panel(5);
			fakeLayout(scroller, { 'tc5.reply': 250 });
			scroller.scrollTop = 200;
			await rerender({ toolCalls: [...more(5), reply('c5', 'A long answer', 5)], live: true });
			// The answer starts at 300px: its top is the place to read from.
			expect(scroller.scrollTop).toBe(300 - 8);
		});

		it('leaves a reader of a tall card alone when the next item arrives', async () => {
			const { scroller, rerender } = panel(5);
			fakeLayout(scroller, { 'tc5.reply': 250 });
			scroller.scrollTop = 200;
			const tall = [...more(5), reply('c5', 'A long answer', 5)];
			await rerender({ toolCalls: tall, live: true });
			expect(scroller.scrollTop).toBe(292);
			await rerender({ toolCalls: [...tall, call({ callId: 'n', startMs: 6 })], live: true });
			expect(scroller.scrollTop).toBe(292);
			expect(newItem()?.textContent?.trim()).toBe('1 new');
		});

		it('starts afresh when a different conversation replaces the items', async () => {
			const { scroller, rerender } = panel(5);
			fakeLayout(scroller);
			scroller.scrollTop = 0;
			await rerender({ toolCalls: more(6), live: true });
			expect(newItem()).not.toBeNull();
			// Another conversation, opened at the top, with no leftover offer.
			const other = Array.from({ length: 4 }, (_, i) => call({ callId: `o${i}`, startMs: i }));
			await rerender({ toolCalls: other, live: false });
			expect(newItem()).toBeNull();
			expect(scroller.scrollTop).toBe(0);
			// And one that starts empty then fills: no offer either.
			await rerender({ toolCalls: [], live: true });
			await rerender({ toolCalls: [call({ callId: 'z' })], live: true });
			expect(newItem()).toBeNull();
		});

		it('tells screen readers what arrived', async () => {
			const { container, rerender } = panel(1);
			const status = () => container.querySelector('[role="status"]')?.textContent;
			await rerender({
				toolCalls: [...more(1), call({ callId: 'n', label: 'Saved to memory', startMs: 1 })],
				live: true
			});
			expect(status()).toBe('Saved to memory');
			await rerender({
				toolCalls: [...more(1), call({ callId: 'n', label: 'Saved to memory', startMs: 1 })],
				drafts: [draft({ atMs: 2 })],
				issueCards: [issue({ atMs: 3 })],
				live: true
			});
			expect(status()).toBe('2 new items');
		});

		it('does not move when a call changes without a new item', async () => {
			const { scroller, rerender } = panel(5);
			fakeLayout(scroller);
			scroller.scrollTop = 0;
			await rerender({
				toolCalls: more(5).map((c) => ({ ...c, label: 'Changed' })),
				live: true
			});
			expect(scroller.scrollTop).toBe(0);
			expect(newItem()).toBeNull();
		});

		it('opens a past conversation at the top', () => {
			const { scroller } = panel(8, false);
			fakeLayout(scroller);
			expect(scroller.scrollTop).toBe(0);
		});

		it('can be reached with Tab', () => {
			const { scroller } = panel(1);
			expect(scroller.tabIndex).toBe(0);
		});
	});

	describe('times (#157)', () => {
		// A local time, whatever zone the tests run in.
		const startedAt = new Date(2026, 11, 3, 14, 3, 20).getTime();
		const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim();
		const mark = (id: string, startMs: number, extra: Record<string, number> = {}) =>
			call({
				callId: `delegation-${id}`,
				name: 'session.delegation',
				label: 'Handed to the reasoning model',
				args: { id, ...extra },
				startMs,
				endMs: startMs
			});

		it('shows when each item started, and how long a call took', () => {
			const { container } = render(WorkPanel, {
				startedAt,
				toolCalls: [
					call({ callId: 'a', label: 'Searched the web', startMs: 2_000, endMs: 5_250 }),
					call({ callId: 'b', label: 'Searching…', status: 'running', startMs: 6_000 }),
					call({
						callId: 'u',
						name: 'user.input',
						kind: 'function',
						label: 'You sent a message',
						args: { text: 'Look at this', images: [], files: [] },
						startMs: 7_000,
						endMs: 7_000
					}),
					reply('m1', 'Done.', 9_000)
				],
				drafts: [draft({ atMs: 10_000 })],
				issueCards: [issue({ atMs: 11_000 })]
			});
			const times = [...container.querySelectorAll('time')].map((t) => text(t));
			// Search with its duration; a call still running has none; cards show the start only.
			expect(times).toEqual([
				'14:03:22 · 3.3 s',
				'14:03:26',
				'14:03:27',
				'14:03:29',
				'14:03:30',
				'14:03:31'
			]);
			const first = container.querySelector('time')!;
			expect(first.getAttribute('datetime')).toBe(new Date(startedAt + 2_000).toISOString());
		});

		it('shows no times without the conversation’s start', () => {
			const { container } = render(WorkPanel, {
				toolCalls: [call({ callId: 'a', startMs: 2_000, endMs: 3_000 })],
				drafts: [draft()]
			});
			expect(container.querySelectorAll('time')).toHaveLength(0);
		});

		it('keeps the delegation mark out of the list of work', () => {
			const { container } = render(WorkPanel, {
				startedAt,
				toolCalls: [mark('d1', 1_000)]
			});
			expect(container.querySelectorAll('[data-entry]')).toHaveLength(0);
			expect(container.querySelector('.empty')).not.toBeNull();
		});

		it('opens a delegation’s timeline under its answer, with each step from the start', async () => {
			const { container } = render(WorkPanel, {
				startedAt,
				toolCalls: [
					mark('d1', 10_000, { speechEndMs: 9_600, voiceMs: 11_200, answerMs: 22_400 }),
					call({
						callId: 'ws',
						label: 'Searched the web',
						delegationId: 'd1',
						startMs: 12_000,
						endMs: 16_100
					}),
					{ ...reply('m1', 'Here it is.', 21_800), delegationId: 'd1' }
				]
			});
			const details = container.querySelector<HTMLDetailsElement>('.reply details')!;
			expect(details.open).toBe(false);
			expect(text(details.querySelector('summary'))).toBe('Timeline · reply 11.8 s · voice 12.4 s');
			await fireEvent.click(details.querySelector('summary')!);
			expect(details.open).toBe(true);
			expect([...details.querySelectorAll('li')].map((li) => text(li))).toEqual([
				'−0.4 s Your last words arrived',
				'0.0 s Handed to the reasoning model',
				'+1.2 s Voice began speaking',
				'+2.0 s Searched the web · took 4.1 s',
				'+11.8 s Reasoning model replied',
				'+12.4 s Voice began the answer'
			]);
		});

		it('shows the timeline of a delegation with no tool calls', () => {
			const { container } = render(WorkPanel, {
				startedAt,
				toolCalls: [
					mark('d1', 1_000),
					{ ...reply('m1', 'Short answer.', 3_500), delegationId: 'd1' }
				]
			});
			const details = container.querySelector('.reply details')!;
			expect(text(details.querySelector('summary'))).toBe('Timeline · reply 2.5 s');
			expect([...details.querySelectorAll('li')].map((li) => text(li))).toEqual([
				'0.0 s Handed to the reasoning model',
				'+2.5 s Reasoning model replied'
			]);
		});

		it('puts the timeline under the last call when the delegation got no reply', () => {
			const { container } = render(WorkPanel, {
				startedAt,
				toolCalls: [
					mark('d1', 0),
					call({
						callId: 'k',
						kind: 'function',
						name: 'save_memory',
						label: 'Saved',
						delegationId: 'd1',
						startMs: 500
					})
				]
			});
			expect(container.querySelector('.reply')).toBeNull();
			expect(container.querySelectorAll('details')).toHaveLength(1);
			expect(container.querySelector('[data-entry="tk"] details')).not.toBeNull();
		});

		it('shows a past conversation’s stored times the same way as a live one', () => {
			// What the store returns for a finished conversation: plain records, no live state.
			const stored = [
				mark('d1', 4_000, { voiceMs: 4_500, answerMs: 9_000 }),
				call({
					callId: 'ws',
					label: 'Searched the web',
					delegationId: 'd1',
					startMs: 5_000,
					endMs: 7_000
				}),
				{ ...reply('m1', 'Found it.', 8_000), delegationId: 'd1' }
			];
			const live = render(WorkPanel, { startedAt, toolCalls: stored, live: true });
			const past = render(WorkPanel, { startedAt, toolCalls: stored });
			expect(past.container.innerHTML).toBe(live.container.innerHTML);
			expect([...past.container.querySelectorAll('time')].map((t) => text(t))).toEqual([
				'14:03:25 · 2.0 s',
				'14:03:28'
			]);
		});
	});
});
