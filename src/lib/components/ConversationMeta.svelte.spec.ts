import { fireEvent, render } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import type { Conversation } from '#lib/store/index.ts';
import ConversationMeta from './ConversationMeta.svelte';

const conversation = (over: Partial<Conversation> = {}): Conversation => ({
	id: 'c1',
	projectId: 'p1',
	startedAt: Date.parse('2026-11-23T17:20:00Z'),
	endedAt: Date.parse('2026-11-23T17:30:00Z'),
	endReason: 'stopped',
	voiceModel: 'gpt-live-1.1',
	usage: { active_seconds: 600, paused_seconds: 0, seconds: 600 },
	backendUsage: [],
	...over
});

const line = (container: HTMLElement) =>
	container.querySelector('p')?.textContent?.replace(/\s+/g, ' ').trim();

describe('ConversationMeta', () => {
	it('ends the header line with the estimated cost, spaced like the rest', () => {
		const { container } = render(ConversationMeta, { conversation: conversation() });
		expect(line(container)).toMatch(/ · 10 min · Stopped · read-only · Estimated cost: ≈ \$0\.50$/);
	});

	it('prices an older conversation without usage by its length, with the default model', () => {
		const { container } = render(ConversationMeta, {
			conversation: conversation({
				usage: undefined,
				voiceModel: undefined,
				backendUsage: undefined
			})
		});
		// 10 min × $0.05.
		expect(line(container)).toMatch(/ · read-only · Estimated cost: ≈ \$0\.50$/);
	});

	it('shows no cost without usage or an end time', () => {
		const { container } = render(ConversationMeta, {
			conversation: conversation({
				endedAt: undefined,
				endReason: undefined,
				usage: undefined,
				voiceModel: undefined,
				backendUsage: undefined
			})
		});
		expect(line(container)).toMatch(/ · not ended · read-only$/);
		expect(container.querySelector('button')).toBeNull();
	});

	it('opens and closes the breakdown, and starts closed for another conversation', async () => {
		const { container, getByRole, rerender } = render(ConversationMeta, {
			conversation: conversation()
		});
		const button = getByRole('button', { name: /Estimated cost/ });
		expect(button.getAttribute('aria-expanded')).toBe('false');
		expect(container.querySelector('#cost-breakdown')).toBeNull();
		await fireEvent.click(button);
		expect(button.getAttribute('aria-expanded')).toBe('true');
		expect(container.querySelector('#cost-breakdown')).not.toBeNull();
		await rerender({ conversation: conversation({ id: 'c2' }) });
		expect(container.querySelector('#cost-breakdown')).toBeNull();
		await fireEvent.click(getByRole('button', { name: /Estimated cost/ }));
		await fireEvent.click(getByRole('button', { name: /Estimated cost/ }));
		expect(container.querySelector('#cost-breakdown')).toBeNull();
	});
});
