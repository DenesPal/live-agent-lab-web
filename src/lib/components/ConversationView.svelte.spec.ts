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
	it('shows the colleague’s last message and what the user is saying now', () => {
		const { container } = render(ConversationView, { fragments: history, live: true });
		expect(container.querySelector('.assistant .text')?.textContent?.trim()).toBe('Here it is.');
		expect(container.querySelector('.user .text')?.textContent?.trim()).toBe('And the next one?');
		// Not the earlier user line, and no full transcript until it is opened.
		expect(container.textContent).not.toContain('Can you show issue three?');
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it('shows only the colleague’s message once the colleague answers', () => {
		const { container } = render(ConversationView, {
			fragments: [...history, said(3, 'assistant', 'Next one is open.')],
			live: true
		});
		expect(container.querySelector('.assistant .text')?.textContent?.trim()).toBe(
			'Next one is open.'
		);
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
		expect(previews().className).not.toContain('hidden');
		await fireEvent.click(toggle());
		expect(toggle().getAttribute('aria-expanded')).toBe('false');
		expect(toggle().getAttribute('aria-label')).toBe('Show latest speech');
		expect(previews().className).toContain('max-[720px]:hidden');
		expect(screen.getByRole('button', { name: 'Open full transcript' })).not.toBeNull();
		await fireEvent.click(toggle());
		expect(previews().className).not.toContain('hidden');
	});

	it('keeps the user’s last words out of a finished conversation', () => {
		const { container } = render(ConversationView, { fragments: history });
		expect(container.querySelector('.assistant .text')?.textContent?.trim()).toBe('Here it is.');
		expect(container.querySelector('.user')).toBeNull();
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
