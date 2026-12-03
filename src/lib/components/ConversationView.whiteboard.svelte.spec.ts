import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToolCall } from '#lib/store/index.ts';

const rendered = vi.hoisted(() => ({ calls: 0 }));
vi.mock('#lib/whiteboard/mermaid.ts', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/whiteboard/mermaid.ts')>()),
	renderMermaid: (source: string) => {
		rendered.calls++;
		return Promise.resolve(`<svg><text>${source}</text></svg>`);
	}
}));

import ConversationView from './ConversationView.svelte';

const draw = (callId: string, source: string, status: ToolCall['status'] = 'done'): ToolCall => ({
	conversationId: 'c1',
	callId,
	name: 'draw_mermaid',
	kind: 'function',
	args: { source },
	status,
	label: 'Drew a diagram on the whiteboard',
	startMs: Number(callId.slice(1))
});
const drawSvg = (callId: string, svg: string, status: ToolCall['status'] = 'done'): ToolCall => ({
	...draw(callId, '', status),
	name: 'draw_svg',
	args: { svg },
	label: 'Drew a picture on the whiteboard'
});
const other: ToolCall = {
	conversationId: 'c1',
	callId: 'c0',
	name: 'save_memory',
	kind: 'function',
	args: {},
	status: 'done',
	label: 'Saved to memory',
	startMs: 0
};

/** Hidden from sight and from the keyboard (the CSS class and `inert` go together). */
const hidden = (id: string) => document.getElementById(id)?.classList.contains('invisible');
const tab = (name: string) => screen.queryByRole('tab', { name: new RegExp(name) });

beforeEach(() => vi.restoreAllMocks());

const drawn = (root: ParentNode) =>
	decodeURIComponent(root.querySelector('.diagram img')?.getAttribute('src') ?? '');

describe('ConversationView whiteboard tab (#136)', () => {
	it('has no tabs until the first successful draw', async () => {
		const view = render(ConversationView, { fragments: [], toolCalls: [other], live: true });
		expect(screen.queryByRole('tablist')).toBeNull();
		await view.rerender({
			fragments: [],
			toolCalls: [other, draw('c1', 'flowchart TD\n A --> B', 'error')],
			live: true
		});
		expect(screen.queryByRole('tablist')).toBeNull();
		await view.rerender({
			fragments: [],
			toolCalls: [other, draw('c2', 'flowchart TD\n A --> B', 'running')],
			live: true
		});
		expect(screen.queryByRole('tablist')).toBeNull();
	});

	it('shows the tab and switches to it on the first draw of a live conversation', async () => {
		const view = render(ConversationView, { fragments: [], toolCalls: [other], live: true });
		await view.rerender({
			fragments: [],
			toolCalls: [other, draw('c1', 'flowchart TD\n A --> B')],
			live: true
		});
		expect(tab('Whiteboard')?.getAttribute('aria-selected')).toBe('true');
		expect(tab('Work')?.getAttribute('aria-selected')).toBe('false');
		await waitFor(() => expect(drawn(view.container)).toContain('A --> B'));
		expect(screen.getAllByRole('status').map((s) => s.textContent)).toContain(
			'The whiteboard has a new drawing (1).'
		);
	});

	it('shows the last drawing of either tool: SVG after Mermaid, and Mermaid after SVG (#145)', async () => {
		const circle =
			'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle r="4"/></svg>';
		const view = render(ConversationView, {
			fragments: [],
			toolCalls: [draw('c1', 'flowchart TD\n A --> B')],
			live: true
		});
		await waitFor(() => expect(drawn(view.container)).toContain('A --> B'));
		await view.rerender({
			fragments: [],
			toolCalls: [draw('c1', 'flowchart TD\n A --> B'), drawSvg('c2', circle)],
			live: true
		});
		await waitFor(() => expect(drawn(view.container)).toContain('<circle'));
		expect(screen.getByText('SVG source')).toBeTruthy();
		expect(view.container.querySelector('details pre')?.textContent).toBe(circle);
		await view.rerender({
			fragments: [],
			toolCalls: [
				draw('c1', 'flowchart TD\n A --> B'),
				drawSvg('c2', circle),
				draw('c3', 'flowchart TD\n X --> Y')
			],
			live: true
		});
		await waitFor(() => expect(drawn(view.container)).toContain('X --> Y'));
		expect(drawn(view.container)).not.toContain('<circle');
		expect(screen.getByText('Mermaid source')).toBeTruthy();
	});

	it('goes back to the work and to the whiteboard again, keeping the work panel mounted', async () => {
		const view = render(ConversationView, {
			fragments: [],
			toolCalls: [other],
			live: true
		});
		const panel = view.container.querySelector('[role="region"][aria-label="Work"]');
		await view.rerender({
			fragments: [],
			toolCalls: [other, draw('c1', 'flowchart TD\n A --> B')],
			live: true
		});
		await fireEvent.click(tab('Work')!);
		expect(tab('Work')?.getAttribute('aria-selected')).toBe('true');
		expect(hidden('panel-board')).toBe(true);
		expect(hidden('panel-work')).toBe(false);
		await fireEvent.click(tab('Whiteboard')!);
		expect(hidden('panel-work')).toBe(true);
		expect(view.container.querySelector('[role="region"][aria-label="Work"]')).toBe(panel);
	});

	it('moves between the tabs with the arrow keys', async () => {
		render(ConversationView, { fragments: [], toolCalls: [draw('c1', 'flowchart TD\n A --> B')] });
		expect(tab('Work')?.getAttribute('aria-selected')).toBe('true');
		await fireEvent.keyDown(tab('Work')!, { key: 'ArrowRight' });
		expect(tab('Whiteboard')?.getAttribute('aria-selected')).toBe('true');
		expect(document.activeElement).toBe(tab('Whiteboard'));
		await fireEvent.keyDown(tab('Whiteboard')!, { key: 'Home' });
		expect(tab('Work')?.getAttribute('aria-selected')).toBe('true');
	});

	it('does not redraw the board when other tool calls or words arrive (it redrew on every word)', async () => {
		rendered.calls = 0;
		const first = draw('c1', 'flowchart TD\n A --> B');
		const view = render(ConversationView, { fragments: [], toolCalls: [first], live: true });
		await waitFor(() => expect(drawn(view.container)).toContain('A --> B'));
		const before = rendered.calls;
		for (let i = 0; i < 3; i++) {
			// What a transcript word does: a new `toolCalls` array holding the same calls.
			await view.rerender({ fragments: [], toolCalls: [{ ...other }, { ...first }], live: true });
			await new Promise((resolve) => setTimeout(resolve, 10));
		}
		expect(rendered.calls).toBe(before);
	});

	it('replaces the diagram on a second draw and only marks the tab when the work is open', async () => {
		const view = render(ConversationView, {
			fragments: [],
			toolCalls: [draw('c1', 'flowchart TD\n First --> B')],
			live: true
		});
		await fireEvent.click(tab('Work')!);
		await view.rerender({
			fragments: [],
			toolCalls: [
				draw('c1', 'flowchart TD\n First --> B'),
				draw('c2', 'flowchart TD\n Second --> B')
			],
			live: true
		});
		expect(tab('Work')?.getAttribute('aria-selected')).toBe('true');
		expect(tab('Whiteboard')?.textContent).toContain('(updated)');
		await fireEvent.click(tab('Whiteboard')!);
		expect(tab('Whiteboard')?.textContent).not.toContain('(updated)');
		await waitFor(() => expect(drawn(view.container)).toContain('Second'));
		expect(drawn(view.container)).not.toContain('First');
	});

	it('shows the last diagram of a past conversation, opened on the work', async () => {
		const view = render(ConversationView, {
			fragments: [],
			toolCalls: [
				draw('c1', 'flowchart TD\n First --> B'),
				draw('c2', 'flowchart TD\n Second --> B'),
				draw('c3', 'flowchart TD\n Broken[', 'error')
			]
		});
		expect(tab('Work')?.getAttribute('aria-selected')).toBe('true');
		await fireEvent.click(tab('Whiteboard')!);
		await waitFor(() => expect(drawn(view.container)).toContain('Second'));
	});

	it('goes back to the work when a new conversation starts in the same view', async () => {
		const view = render(ConversationView, {
			fragments: [],
			toolCalls: [],
			live: true
		});
		await view.rerender({
			fragments: [],
			toolCalls: [draw('c1', 'flowchart TD\n A --> B')],
			live: true
		});
		expect(tab('Whiteboard')?.getAttribute('aria-selected')).toBe('true');
		await view.rerender({ fragments: [], toolCalls: [], live: true });
		expect(screen.queryByRole('tablist')).toBeNull();
		await view.rerender({
			fragments: [],
			toolCalls: [draw('c1', 'flowchart TD\n X --> Y')],
			live: true
		});
		expect(tab('Whiteboard')?.getAttribute('aria-selected')).toBe('true');
	});
});
