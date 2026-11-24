import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import type { UsageTotals } from '#lib/store/index.ts';
import CostTotals from './CostTotals.svelte';

const totals: UsageTotals = {
	since: Date.UTC(2026, 10, 20, 12),
	conversations: 3,
	voice: [{ model: 'gpt-live-1.1', sessions: 3, activeSeconds: 540, standbySeconds: 60 }],
	reasoning: [
		{
			model: 'gpt-6-luna',
			requests: 4,
			inputTokens: 120_400,
			cachedInputTokens: 98_700,
			outputTokens: 3_200,
			reasoningTokens: 1_100,
			webSearchCalls: 0
		}
	],
	summary: []
};
const empty: UsageTotals = { since: 0, conversations: 0, voice: [], reasoning: [], summary: [] };

describe('CostTotals', () => {
	it('says when nothing is counted, and offers no breakdown', () => {
		render(CostTotals, { totals: empty, onreset: vi.fn() });
		expect(screen.getByText('Nothing counted yet')).toBeTruthy();
		expect(screen.queryByRole('button')).toBeNull();
	});

	it('shows the total and opens the breakdown', async () => {
		render(CostTotals, { totals, onreset: vi.fn() });
		const toggle = screen.getByRole('button', { name: /Estimated total/ });
		expect(toggle.textContent).toMatch(/≈ \$0\.\d\d/);
		expect(screen.getByText(/3 conversations/)).toBeTruthy();
		expect(toggle.getAttribute('aria-expanded')).toBe('false');
		await fireEvent.click(toggle);
		expect(toggle.getAttribute('aria-expanded')).toBe('true');
		expect(
			screen.getByRole('region', { name: 'Estimated cost of all conversations' })
		).toBeTruthy();
		expect(screen.getByText(/3 sessions · 9 min active/)).toBeTruthy();
	});

	it('confirms a reset with Cancel below the Reset button, focused', async () => {
		const onreset = vi.fn(() => Promise.resolve());
		render(CostTotals, { totals, onreset });
		await fireEvent.click(screen.getByRole('button', { name: /Estimated total/ }));
		await fireEvent.click(screen.getByRole('button', { name: 'Reset counters' }));
		expect(onreset).not.toHaveBeenCalled();
		const group = screen.getByRole('group', { name: 'Reset the counters?' });
		const buttons = [...group.querySelectorAll('button')].map((b) => b.textContent?.trim());
		// Reset first, Cancel after it (below it).
		expect(buttons).toEqual(['Reset', 'Cancel']);
		await waitFor(() =>
			expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }))
		);
	});

	it('backs out with Cancel or Escape without resetting', async () => {
		const onreset = vi.fn(() => Promise.resolve());
		render(CostTotals, { totals, onreset });
		await fireEvent.click(screen.getByRole('button', { name: /Estimated total/ }));
		await fireEvent.click(screen.getByRole('button', { name: 'Reset counters' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(screen.queryByRole('group', { name: 'Reset the counters?' })).toBeNull();
		await fireEvent.click(screen.getByRole('button', { name: 'Reset counters' }));
		await fireEvent.keyDown(screen.getByRole('button', { name: 'Cancel' }), { key: 'Escape' });
		expect(screen.queryByRole('group', { name: 'Reset the counters?' })).toBeNull();
		expect(onreset).not.toHaveBeenCalled();
	});

	it('resets on the confirm and closes the breakdown', async () => {
		const onreset = vi.fn(() => Promise.resolve());
		render(CostTotals, { totals, onreset });
		await fireEvent.click(screen.getByRole('button', { name: /Estimated total/ }));
		await fireEvent.click(screen.getByRole('button', { name: 'Reset counters' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
		expect(onreset).toHaveBeenCalledTimes(1);
		await waitFor(() => expect(screen.queryByRole('region')).toBeNull());
	});

	it('reports a failed reset', async () => {
		const onreset = vi.fn(() => Promise.reject(new Error('disk full')));
		render(CostTotals, { totals, onreset });
		await fireEvent.click(screen.getByRole('button', { name: /Estimated total/ }));
		await fireEvent.click(screen.getByRole('button', { name: 'Reset counters' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
		expect((await screen.findByRole('alert')).textContent).toContain('disk full');
	});
});
