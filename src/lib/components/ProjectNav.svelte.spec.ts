import { render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import ProjectNav from './ProjectNav.svelte';

// `resolve` from $app/paths is a plain base-path join in the component tests.
const links = () => screen.getAllByRole('link');

describe('ProjectNav', () => {
	it('links the conversation, memory and settings of the project, in that order', () => {
		render(ProjectNav, { projectId: 'p1', name: 'Atlas' });
		expect(screen.getByText('Atlas')).toBeTruthy();
		expect(links().map((a) => a.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
			'Conversation',
			'Memory',
			'Settings'
		]);
		expect(links().map((a) => a.getAttribute('href'))).toEqual([
			'/p/p1',
			'/p/p1/memory',
			'/p/p1/settings'
		]);
	});

	it('marks only the tab on show as the current page', () => {
		render(ProjectNav, { projectId: 'p1', name: 'Atlas', current: 'memory' });
		const current = links().filter((a) => a.getAttribute('aria-current') === 'page');
		expect(current.map((a) => a.textContent?.trim())).toEqual(['Memory']);
	});

	it('marks none as current on a past conversation', () => {
		render(ProjectNav, { projectId: 'p1', name: 'Atlas' });
		expect(links().some((a) => a.hasAttribute('aria-current'))).toBe(false);
	});

	it('shows a live mark on the Conversation tab only while it runs', () => {
		const { unmount } = render(ProjectNav, { projectId: 'p1', name: 'Atlas' });
		expect(screen.queryByText('(live)')).toBeNull();
		unmount();
		render(ProjectNav, { projectId: 'p1', name: 'Atlas', current: 'memory', live: true });
		expect(screen.getByText('(live)').closest('a')?.getAttribute('href')).toBe('/p/p1');
	});
});
