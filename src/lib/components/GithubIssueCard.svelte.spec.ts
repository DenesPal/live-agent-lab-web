import { render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import type { IssueCard } from '#lib/store/index.ts';
import GithubIssueCard from './GithubIssueCard.svelte';
import Transcript from './Transcript.svelte';

function card(over: Partial<IssueCard> = {}): IssueCard {
	return {
		conversationId: 'c1',
		id: 'I1',
		repo: 'acme/beta',
		number: 12,
		url: 'https://github.com/acme/beta/issues/12',
		title: 'Login page',
		body: '## Steps\n- [ ] one',
		labels: ['ui'],
		state: 'open',
		origin: 'read',
		author: 'geezer',
		assignees: ['ada', 'bob'],
		atMs: 0,
		...over
	};
}

describe('GithubIssueCard', () => {
	it('shows the real issue: number link, state, people, body and labels', () => {
		const { container } = render(GithubIssueCard, { card: card() });
		expect(screen.getByRole('article').getAttribute('aria-label')).toBe(
			'GitHub issue acme/beta#12: Login page'
		);
		expect(screen.getByRole('heading', { name: 'Login page' })).toBeTruthy();
		const link = screen.getByRole('link', { name: 'Open issue #12 on GitHub' });
		expect(link.getAttribute('href')).toBe('https://github.com/acme/beta/issues/12');
		expect(link.getAttribute('target')).toBe('_blank');
		expect(link.getAttribute('rel')).toBe('noopener noreferrer');
		expect(container.querySelector('.state')?.textContent?.trim()).toBe('Open');
		expect(container.textContent).toContain('Opened by geezer');
		expect(container.textContent).toContain('Assigned to ada, bob');
		expect(container.querySelector('.body h2')?.textContent).toBe('Steps');
		expect(container.textContent).toContain('ui');
		expect(container.textContent).not.toContain('Draft');
	});

	it('renders labels that look the same', () => {
		const { container } = render(GithubIssueCard, { card: card({ labels: ['…AAAA', '…AAAA'] }) });
		expect(container.querySelectorAll('ul.flex li')).toHaveLength(2);
	});

	it('marks closed and newly created issues', () => {
		const closed = render(GithubIssueCard, { card: card({ state: 'closed' }) });
		expect(closed.container.querySelector('.state')?.textContent?.trim()).toBe('Closed');
		closed.unmount();
		const created = render(GithubIssueCard, {
			card: card({ origin: 'created', author: undefined, assignees: [] })
		});
		expect(created.container.textContent).toContain('Created');
		expect(created.container.textContent).not.toContain('Opened by');
	});

	it('keeps injected markup in the body inert', () => {
		const { container } = render(GithubIssueCard, {
			card: card({ body: '<script>alert(1)</script> [x](javascript:alert(1))' })
		});
		expect(container.querySelector('.body script, .body img')).toBeNull();
		expect([...container.querySelectorAll('.body a')].map((a) => a.getAttribute('href'))).toEqual(
			[]
		);
	});
});

describe('Transcript with issue cards', () => {
	it('shows a card after the words that asked for it', () => {
		const { container } = render(Transcript, {
			fragments: [
				{
					conversationId: 'c1',
					seq: 0,
					speaker: 'user',
					startMs: 0,
					endMs: 1,
					text: 'Show issue 12'
				},
				{
					conversationId: 'c1',
					seq: 1,
					speaker: 'assistant',
					startMs: 900,
					endMs: 950,
					text: 'Done'
				}
			],
			issueCards: [card({ atMs: 500 })]
		});
		const order = [...container.querySelectorAll('p.user, p.assistant, article')].map((el) =>
			el.tagName === 'ARTICLE' ? 'card' : el.className.includes('user') ? 'user' : 'assistant'
		);
		expect(order).toEqual(['user', 'card', 'assistant']);
	});
});
