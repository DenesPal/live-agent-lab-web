import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import type { TranscriptFragment } from '#lib/store/index.ts';
import ConversationView from './ConversationView.svelte';

const said = (seq: number, speaker: TranscriptFragment['speaker'], text: string) => ({
	conversationId: 'c1',
	seq,
	speaker,
	startMs: seq,
	endMs: seq,
	text
});

const history = [
	said(0, 'user', 'Can you show issue three?'),
	said(1, 'assistant', 'Here it is.'),
	said(2, 'user', 'And the next one?')
];

describe('ConversationView', () => {
	it('shows the user’s words while they speak, and the colleague’s last message otherwise', async () => {
		const { container, rerender } = render(ConversationView, {
			fragments: history,
			live: true
		});
		// One caption, never two rows: the user's turn is the newest, so it is theirs.
		const captions = () => container.querySelectorAll('[aria-label="Latest speech"] .caption');
		expect(captions()).toHaveLength(1);
		expect(container.querySelector('.user .text')?.textContent?.trim()).toBe('And the next one?');
		expect(container.querySelector('.user')?.textContent).toContain('You');
		expect(container.querySelector('.assistant')).toBeNull();
		// Not the earlier lines, and no full transcript until it is opened.
		expect(container.textContent).not.toContain('Here it is.');
		expect(container.textContent).not.toContain('Can you show issue three?');
		expect(screen.queryByRole('dialog')).toBeNull();
		// The same turn, not live (a finished conversation): the colleague's last message.
		await rerender({ fragments: history, live: false });
		expect(captions()).toHaveLength(1);
		expect(container.querySelector('.assistant .text')?.textContent?.trim()).toBe('Here it is.');
		expect(container.querySelector('.user')).toBeNull();
	});

	it('shows the whole answer when a tool call split it into two messages', () => {
		const { container } = render(ConversationView, {
			fragments: [
				...history,
				said(3, 'assistant', 'Let me open it.'),
				said(4, 'assistant', 'It is open now.')
			],
			live: true
		});
		expect(container.querySelector('.assistant .text')?.textContent?.trim()).toBe(
			'Let me open it. It is open now.'
		);
	});

	it('shows the user’s words when a finished conversation has no answer, and says no transcript only when empty', () => {
		const { container } = render(ConversationView, {
			fragments: [said(0, 'user', 'Anyone there?')]
		});
		expect(container.querySelector('.user .text')?.textContent?.trim()).toBe('Anyone there?');
		expect(container.querySelector('.empty')?.textContent).not.toBe('No transcript.');
	});

	it('hides and shows the previews on phones, keeping the way to the full transcript', async () => {
		const { container } = render(ConversationView, { fragments: history, live: true });
		const previews = () =>
			container.querySelector<HTMLElement>('[aria-label="Latest speech"] [aria-live]')!;
		const toggle = () => screen.getByRole('button', { name: /latest speech$/ });
		expect(toggle().getAttribute('aria-expanded')).toBe('true');
		expect(previews().className).not.toContain('max-[720px]:hidden');
		await fireEvent.click(toggle());
		expect(toggle().getAttribute('aria-expanded')).toBe('false');
		expect(toggle().getAttribute('aria-label')).toBe('Show latest speech');
		expect(previews().className).toContain('max-[720px]:hidden');
		expect(screen.getByRole('button', { name: 'Open full transcript' })).not.toBeNull();
		await fireEvent.click(toggle());
		expect(previews().className).not.toContain('max-[720px]:hidden');
	});

	it('keeps the user’s last words out of a finished conversation', () => {
		const { container } = render(ConversationView, { fragments: history });
		expect(container.querySelector('.assistant .text')?.textContent?.trim()).toBe('Here it is.');
		expect(container.querySelector('.user')).toBeNull();
	});

	it('keeps the colleague’s message while the user’s turn holds only whitespace', () => {
		const { container } = render(ConversationView, {
			fragments: [said(0, 'user', 'Hi'), said(1, 'assistant', 'Hello'), said(2, 'user', ' ')],
			live: true
		});
		expect(container.querySelector('.assistant .text')?.textContent?.trim()).toBe('Hello');
		expect(container.querySelector('.user')).toBeNull();
	});

	it('keeps the caption area two lines high whoever speaks and however much they say', async () => {
		const long = 'word '.repeat(400);
		const view = render(ConversationView, { fragments: [], live: true });
		const area = () =>
			view.container.querySelector<HTMLElement>('[aria-label="Latest speech"] [aria-live]')!;
		const text = () =>
			view.container.querySelector<HTMLElement>('[aria-label="Latest speech"] .text');
		// Two lines of the 20px line height (leading-5), wide screens and narrow alike (no
		// breakpoint prefix on the height), and clipped rather than grown.
		const fixed = (el: HTMLElement) => {
			const classes = el.className.split(/\s+/);
			expect(classes).toContain('h-10');
			expect(classes).toContain('overflow-hidden');
			expect(classes.filter((c) => /(^|:)(max-h|min-h|h)-/.test(c) && c !== 'h-10')).toEqual([]);
		};
		// Empty, then a short and a very long turn by each speaker: always the same area.
		fixed(area());
		const turns: [TranscriptFragment['speaker'], string][] = [
			['user', 'Hi'],
			['user', long],
			['assistant', 'Hello'],
			['assistant', long]
		];
		for (const [i, [speaker, words]] of turns.entries()) {
			await view.rerender({ fragments: [said(i, speaker, words)], live: true });
			fixed(area());
			fixed(text()!);
			expect(view.container.querySelectorAll('[aria-label="Latest speech"] .caption')).toHaveLength(
				1
			);
		}
		// The empty states use the same area.
		await view.rerender({ fragments: [], live: true, muted: true });
		fixed(area());
		await view.rerender({ fragments: [], live: false });
		fixed(area());
	});

	it('names the assistant “Colleague” by default and by the label it is given', async () => {
		const answered = [said(0, 'user', 'Hi'), said(1, 'assistant', 'Hello')];
		const view = render(ConversationView, { fragments: answered });
		const stripLabel = () =>
			view.container
				.querySelector('[aria-label="Latest speech"] .caption span')
				?.textContent?.trim();
		expect(stripLabel()).toBe('Colleague');
		await fireEvent.click(screen.getByRole('button', { name: 'Open full transcript' }));
		const dialog = () => screen.getByRole('dialog', { name: 'Transcript' });
		expect(dialog().textContent).toContain('Colleague');
		await fireEvent.click(screen.getByRole('button', { name: 'Close transcript' }));
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		await view.rerender({ fragments: answered, assistantLabel: 'Lecturer' });
		expect(stripLabel()).toBe('Lecturer');
		await fireEvent.click(screen.getByRole('button', { name: 'Open full transcript' }));
		expect(dialog().textContent).toContain('Lecturer');
		expect(dialog().textContent).not.toContain('Colleague');
		expect(dialog().textContent).toContain('You');
	});

	it('says what is missing when nothing was said', async () => {
		const view = render(ConversationView, { fragments: [] });
		const strip = () => view.container.querySelector('[aria-label="Latest speech"] .empty');
		expect(strip()?.textContent).toBe('No transcript.');
		await view.rerender({ fragments: [], live: true });
		expect(strip()?.textContent).toBe('Listening… say something.');
		await view.rerender({ fragments: [], live: true, muted: true });
		expect(strip()?.textContent).toContain('Microphone muted');
	});

	it('opens the full transcript for reading back, and closes it again', async () => {
		render(ConversationView, { fragments: history, live: true });
		await fireEvent.click(screen.getByRole('button', { name: 'Open full transcript' }));
		const dialog = screen.getByRole('dialog', { name: 'Transcript' });
		expect(dialog.textContent).toContain('Can you show issue three?');
		expect(dialog.textContent).toContain('Here it is.');
		await fireEvent.click(screen.getByRole('button', { name: 'Close transcript' }));
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
	});

	it('shows when each turn of the full transcript started, and when work started (#157)', async () => {
		// A local time, whatever zone the tests run in.
		const startedAt = new Date(2026, 11, 3, 14, 3, 20).getTime();
		const turns = [
			{ ...said(0, 'user', 'Can you show issue three?'), startMs: 2_000 },
			{ ...said(1, 'assistant', 'Let me look.'), startMs: 4_400 },
			// A tool call split this answer; it is one turn, started at its first words.
			{ ...said(2, 'assistant', 'Here it is.'), startMs: 9_000 }
		];
		const search = {
			conversationId: 'c1',
			callId: 'ws',
			name: 'web_search',
			kind: 'builtin' as const,
			args: {},
			status: 'done' as const,
			label: 'Searched the web',
			startMs: 5_000,
			endMs: 8_100
		};
		const { container } = render(ConversationView, {
			fragments: turns,
			toolCalls: [search],
			startedAt
		});
		expect(
			[...container.querySelectorAll('[aria-label="Work"] time')].map((t) => t.textContent?.trim())
		).toEqual(['14:03:25 · 3.1 s']);
		await fireEvent.click(screen.getByRole('button', { name: 'Open full transcript' }));
		const dialog = screen.getByRole('dialog', { name: 'Transcript' });
		expect([...dialog.querySelectorAll('time')].map((t) => t.textContent?.trim())).toEqual([
			'14:03:22',
			'14:03:24'
		]);
	});

	it('lets the open transcript announce the speech instead of the strip', async () => {
		render(ConversationView, { fragments: history, live: true });
		const announcing = () =>
			document.querySelectorAll('[aria-live="polite"]:not([role="status"])').length;
		expect(announcing()).toBe(1);
		await fireEvent.click(screen.getByRole('button', { name: 'Open full transcript' }));
		expect(announcing()).toBe(1);
		expect(document.querySelector('[role="dialog"] [aria-live="polite"]')).not.toBeNull();
	});

	it('leaves the work as it was while speech streams in', async () => {
		const toolCalls = [
			{
				conversationId: 'c1',
				callId: 'a',
				name: 'save_memory',
				kind: 'function' as const,
				args: {},
				status: 'done' as const,
				label: 'Saved to memory',
				startMs: 0
			}
		];
		const view = render(ConversationView, { fragments: history, toolCalls, live: true });
		const panel = view.container.querySelector('[role="region"][aria-label="Work"]')!;
		const before = panel.innerHTML;
		await view.rerender({
			fragments: [...history, said(3, 'assistant', 'Next one is open, and more words follow.')],
			toolCalls,
			live: true
		});
		expect(view.container.querySelector('[role="region"][aria-label="Work"]')).toBe(panel);
		expect(panel.innerHTML).toBe(before);
	});
});
