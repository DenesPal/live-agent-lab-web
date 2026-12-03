import { render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mermaid = vi.hoisted(() => ({ renderMermaid: vi.fn() }));
vi.mock('#lib/whiteboard/mermaid.ts', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/whiteboard/mermaid.ts')>()),
	renderMermaid: mermaid.renderMermaid
}));

import Whiteboard from './Whiteboard.svelte';

const drawn = (root: ParentNode) =>
	decodeURIComponent(root.querySelector('.diagram img')?.getAttribute('src') ?? '');
const svg = (label: string) => `<svg role="img"><text>${label}</text></svg>`;

beforeEach(() => {
	mermaid.renderMermaid.mockReset();
	mermaid.renderMermaid.mockImplementation((source: string) =>
		Promise.resolve(svg(`drawn: ${source}`))
	);
});

describe('Whiteboard with an SVG drawing (#145)', () => {
	const circle =
		'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><circle r="4"/></svg>';

	it('draws the SVG as an image fitted to the board, on a white page, and lists its source', async () => {
		const { container } = render(Whiteboard, { source: circle, kind: 'svg' });
		await waitFor(() => expect(container.querySelector('.diagram img')).not.toBeNull());
		const img = container.querySelector<HTMLImageElement>('.diagram img');
		expect(img?.getAttribute('src')).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);
		expect(drawn(container)).toContain('<circle');
		expect(img?.getAttribute('width')).toBe('720');
		expect(img?.getAttribute('height')).toBe('360');
		expect(container.querySelector('.diagram')?.classList.contains('bg-white')).toBe(true);
		expect(screen.getByText('SVG source')).toBeTruthy();
		expect(container.querySelector('details pre')?.textContent).toBe(circle);
		// Mermaid is not involved.
		expect(mermaid.renderMermaid).not.toHaveBeenCalled();
	});

	it('never puts the drawing in the page, whatever it holds', async () => {
		const { container } = render(Whiteboard, {
			source:
				'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><script>alert(1)</script><rect onclick="x()"/></svg>',
			kind: 'svg'
		});
		await waitFor(() => expect(container.querySelector('.diagram img')).not.toBeNull());
		expect(container.querySelector('svg, script, rect')).toBeNull();
		expect(drawn(container)).not.toMatch(/script|onclick/);
	});

	it('keeps the previous drawing and says why when an SVG can not be drawn', async () => {
		const view = render(Whiteboard, { source: circle, kind: 'svg' });
		await waitFor(() => expect(drawn(view.container)).toContain('<circle'));
		await view.rerender({ source: '<p>not a drawing</p>', kind: 'svg' });
		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain("Couldn't draw the drawing");
		expect(drawn(view.container)).toContain('<circle');
	});

	it('keeps the look of the old drawing until the new kind has drawn (no dark strokes on a dark card)', async () => {
		const view = render(Whiteboard, { source: circle, kind: 'svg' });
		await waitFor(() => expect(drawn(view.container)).toContain('<circle'));
		mermaid.renderMermaid.mockImplementationOnce(() => new Promise<string>(() => {}));
		await view.rerender({ source: 'flowchart TD\n A --> B', kind: 'mermaid' });
		// The Mermaid draw is pending: the SVG on the board is still an SVG, on its white page.
		expect(view.container.querySelector('.diagram')?.classList.contains('bg-white')).toBe(true);
		expect(view.container.querySelector('.diagram img')?.getAttribute('alt')).toMatch(/^Drawing/);
		expect(view.container.querySelector('.diagram img')?.classList.contains('max-w-full')).toBe(
			true
		);
	});

	it('switches from a diagram to a drawing and back', async () => {
		const view = render(Whiteboard, { source: 'flowchart TD\n A --> B' });
		await waitFor(() => expect(drawn(view.container)).toContain('drawn: flowchart'));
		await view.rerender({ source: circle, kind: 'svg' });
		await waitFor(() => expect(drawn(view.container)).toContain('<circle'));
		await view.rerender({ source: 'flowchart TD\n X --> Y', kind: 'mermaid' });
		await waitFor(() => expect(drawn(view.container)).toContain('X --> Y'));
	});
});

describe('Whiteboard', () => {
	it('draws the diagram and lists its source as text', async () => {
		const { container } = render(Whiteboard, { source: 'flowchart TD\n A --> B' });
		await waitFor(() => expect(container.querySelector('.diagram img')).not.toBeNull());
		expect(drawn(container)).toContain('drawn: flowchart TD');
		expect(container.querySelector('details pre')?.textContent).toBe('flowchart TD\n A --> B');
		expect(mermaid.renderMermaid).toHaveBeenCalledWith('flowchart TD\n A --> B', 'light');
	});

	it('shows the drawing as an image, so nothing in it joins the page', async () => {
		mermaid.renderMermaid.mockResolvedValueOnce(
			'<svg width="120" height="80"><script>alert(1)</script><text>x</text></svg>'
		);
		const { container } = render(Whiteboard, { source: 'flowchart TD\n A --> B' });
		await waitFor(() => expect(container.querySelector('.diagram img')).not.toBeNull());
		const img = container.querySelector<HTMLImageElement>('.diagram img');
		expect(img?.getAttribute('src')).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);
		expect(img?.getAttribute('width')).toBe('120');
		expect(img?.getAttribute('height')).toBe('80');
		expect(container.querySelector('svg, script')).toBeNull();
	});

	it('never shrinks its parts to fit: the panel scrolls (a squeezed card rescaled the diagram)', async () => {
		const { container } = render(Whiteboard, { source: 'flowchart TD\n A --> B' });
		await waitFor(() => expect(container.querySelector('.diagram img')).not.toBeNull());
		// jsdom has no layout, so this pins the cause: in a flex column an `overflow-auto` card
		// may shrink below its content unless it says `shrink-0`.
		expect(container.querySelector('.diagram')?.classList.contains('shrink-0')).toBe(true);
		expect(container.querySelector('details')?.classList.contains('shrink-0')).toBe(true);
	});

	it('replaces the drawing when the source changes, keeping the old one while it draws', async () => {
		let finish!: (svg: string) => void;
		const view = render(Whiteboard, { source: 'one' });
		await waitFor(() => expect(drawn(view.container)).toContain('drawn: one'));
		mermaid.renderMermaid.mockImplementationOnce(
			() => new Promise<string>((resolve) => (finish = resolve))
		);
		await view.rerender({ source: 'two' });
		expect(drawn(view.container)).toContain('drawn: one');
		finish(svg('drawn: two'));
		await waitFor(() => expect(drawn(view.container)).toContain('drawn: two'));
		expect(drawn(view.container)).not.toContain('drawn: one');
	});

	it('ignores a slow draw that a newer one has overtaken', async () => {
		let slow!: (svg: string) => void;
		mermaid.renderMermaid.mockImplementationOnce(
			() => new Promise<string>((resolve) => (slow = resolve))
		);
		const view = render(Whiteboard, { source: 'old' });
		await view.rerender({ source: 'new' });
		await waitFor(() => expect(drawn(view.container)).toContain('drawn: new'));
		slow(svg('drawn: old'));
		await Promise.resolve();
		expect(drawn(view.container)).not.toContain('drawn: old');
	});

	it('says why a draw failed and keeps the last drawing', async () => {
		const view = render(Whiteboard, { source: 'good' });
		await waitFor(() => expect(drawn(view.container)).toContain('drawn: good'));
		mermaid.renderMermaid.mockRejectedValueOnce(new Error('Maximum text size exceeded'));
		await view.rerender({ source: 'bad' });
		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain('Maximum text size exceeded');
		expect(drawn(view.container)).toContain('drawn: good');
	});
});
