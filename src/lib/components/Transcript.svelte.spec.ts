import { render } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import type { ToolCall } from '#lib/store/index.ts';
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
});
