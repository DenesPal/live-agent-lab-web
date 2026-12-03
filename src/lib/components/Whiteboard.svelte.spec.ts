import { render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mermaid = vi.hoisted(() => ({ renderMermaid: vi.fn() }));
vi.mock('#lib/whiteboard/mermaid.ts', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/whiteboard/mermaid.ts')>()),
	renderMermaid: mermaid.renderMermaid
}));

import Whiteboard from './Whiteboard.svelte';

const svg = (label: string) => `<svg role="img"><text>${label}</text></svg>`;

beforeEach(() => {
	mermaid.renderMermaid.mockReset();
	mermaid.renderMermaid.mockImplementation((source: string) =>
		Promise.resolve(svg(`drawn: ${source}`))
	);
});

describe('Whiteboard', () => {
	it('draws the diagram and lists its source as text', async () => {
		const { container } = render(Whiteboard, { source: 'flowchart TD\n A --> B' });
		await waitFor(() => expect(container.querySelector('.diagram svg')).not.toBeNull());
		expect(container.querySelector('.diagram')?.textContent).toContain('drawn: flowchart TD');
		expect(container.querySelector('details pre')?.textContent).toBe('flowchart TD\n A --> B');
		expect(mermaid.renderMermaid).toHaveBeenCalledWith('flowchart TD\n A --> B', 'light');
	});

	it('never shrinks its parts to fit: the panel scrolls (a squeezed card rescaled the diagram)', async () => {
		const { container } = render(Whiteboard, { source: 'flowchart TD\n A --> B' });
		await waitFor(() => expect(container.querySelector('.diagram svg')).not.toBeNull());
		// jsdom has no layout, so this pins the cause: in a flex column an `overflow-auto` card
		// may shrink below its content unless it says `shrink-0`.
		expect(container.querySelector('.diagram')?.classList.contains('shrink-0')).toBe(true);
		expect(container.querySelector('details')?.classList.contains('shrink-0')).toBe(true);
	});

	it('replaces the drawing when the source changes, keeping the old one while it draws', async () => {
		let finish!: (svg: string) => void;
		const view = render(Whiteboard, { source: 'one' });
		await waitFor(() => expect(view.container.textContent).toContain('drawn: one'));
		mermaid.renderMermaid.mockImplementationOnce(
			() => new Promise<string>((resolve) => (finish = resolve))
		);
		await view.rerender({ source: 'two' });
		expect(view.container.textContent).toContain('drawn: one');
		finish(svg('drawn: two'));
		await waitFor(() => expect(view.container.textContent).toContain('drawn: two'));
		expect(view.container.textContent).not.toContain('drawn: one');
	});

	it('ignores a slow draw that a newer one has overtaken', async () => {
		let slow!: (svg: string) => void;
		mermaid.renderMermaid.mockImplementationOnce(
			() => new Promise<string>((resolve) => (slow = resolve))
		);
		const view = render(Whiteboard, { source: 'old' });
		await view.rerender({ source: 'new' });
		await waitFor(() => expect(view.container.textContent).toContain('drawn: new'));
		slow(svg('drawn: old'));
		await Promise.resolve();
		expect(view.container.querySelector('.diagram')?.textContent).not.toContain('drawn: old');
	});

	it('says why a draw failed and keeps the last drawing', async () => {
		const view = render(Whiteboard, { source: 'good' });
		await waitFor(() => expect(view.container.textContent).toContain('drawn: good'));
		mermaid.renderMermaid.mockRejectedValueOnce(new Error('Maximum text size exceeded'));
		await view.rerender({ source: 'bad' });
		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain('Maximum text size exceeded');
		expect(view.container.querySelector('.diagram')?.textContent).toContain('drawn: good');
	});
});
