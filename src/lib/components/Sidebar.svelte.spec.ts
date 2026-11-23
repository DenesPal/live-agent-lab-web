import { fireEvent, render, screen } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Conversation, Project } from '#lib/store/index.ts';
import Sidebar from './Sidebar.svelte';

// Plain stand-ins for the app's state modules and SvelteKit's $app modules, so
// the sidebar renders without IndexedDB or a router.
const state = vi.hoisted(() => ({
	projects: { list: [] as Project[], create: () => Promise.resolve() },
	conversations: { list: [] as Conversation[] },
	live: { active: false, projectId: undefined, snapshot: {}, reset: () => {} }
}));

vi.mock('#lib/state/projects.svelte.ts', () => ({ projects: state.projects }));
vi.mock('#lib/state/conversations.svelte.ts', () => ({ conversations: state.conversations }));
vi.mock('#lib/state/live.svelte.ts', () => ({ live: state.live }));
vi.mock('$app/navigation', () => ({ goto: () => Promise.resolve() }));
vi.mock('$app/state', () => ({ page: { params: {} } }));
vi.mock('$app/paths', () => ({
	resolve: (route: string, params: Record<string, string> = {}) =>
		route.replace(/\[(\w+)\]/g, (_, key: string) => params[key] ?? '')
}));

function project(id: string, name: string): Project {
	return { id, name, repos: [], instructions: '', createdAt: 0 };
}

function conversation(id: string, projectId: string, title: string): Conversation {
	return { id, projectId, title, startedAt: 0, endedAt: 1, endReason: 'stopped' };
}

beforeEach(() => {
	state.projects.list = [project('a', 'Alpha'), project('b', 'Beta')];
	state.conversations.list = [
		conversation('c1', 'a', 'Alpha kickoff'),
		conversation('c2', 'a', 'Alpha follow-up'),
		conversation('c3', 'b', 'Beta planning')
	];
});

const history = (name: string) => screen.queryByRole('list', { name: `Conversations in ${name}` });
const toggle = (name: string) =>
	screen.getByRole('button', { name: new RegExp(`conversations in ${name}$`, 'i') });

describe('Sidebar conversation histories', () => {
	it('collapses every project history by default', () => {
		render(Sidebar);

		expect(toggle('Alpha').getAttribute('aria-expanded')).toBe('false');
		expect(toggle('Beta').getAttribute('aria-expanded')).toBe('false');
		expect(history('Alpha')).toBeNull();
		expect(history('Beta')).toBeNull();
		expect(screen.queryByRole('link', { name: /Alpha kickoff/ })).toBeNull();
		expect(screen.queryByRole('link', { name: /Beta planning/ })).toBeNull();
	});

	it('keeps the New conversation links visible while collapsed', () => {
		render(Sidebar);

		const links = screen.getAllByRole('link', { name: '+ New conversation' });
		expect(links.map((a) => a.getAttribute('href'))).toEqual(['/p/a', '/p/b']);
	});

	it('toggles one project history open and closed with its triangle', async () => {
		render(Sidebar);

		await fireEvent.click(toggle('Alpha'));
		expect(toggle('Alpha').getAttribute('aria-expanded')).toBe('true');
		expect(toggle('Alpha').getAttribute('aria-label')).toBe('Hide conversations in Alpha');
		expect(history('Alpha')).not.toBeNull();
		expect(screen.getByRole('link', { name: /Alpha kickoff/ }).getAttribute('href')).toBe('/c/c1');
		expect(screen.getByRole('link', { name: /Alpha follow-up/ })).toBeTruthy();
		// The other project stays collapsed.
		expect(history('Beta')).toBeNull();
		expect(screen.queryByRole('link', { name: /Beta planning/ })).toBeNull();

		await fireEvent.click(toggle('Alpha'));
		expect(toggle('Alpha').getAttribute('aria-expanded')).toBe('false');
		expect(history('Alpha')).toBeNull();
		expect(screen.queryByRole('link', { name: /Alpha kickoff/ })).toBeNull();
	});

	it('points each triangle at its own history list', () => {
		const { container } = render(Sidebar);

		const id = toggle('Beta').getAttribute('aria-controls');
		expect(id).toBe('history-b');
		expect(container.querySelector(`#${id}`)?.getAttribute('aria-label')).toBe(
			'Conversations in Beta'
		);
	});

	it('disables the triangle of a project with no conversations', () => {
		state.projects.list = [...state.projects.list, project('e', 'Empty')];
		render(Sidebar);

		expect((toggle('Empty') as HTMLButtonElement).disabled).toBe(true);
		expect((toggle('Alpha') as HTMLButtonElement).disabled).toBe(false);
	});
});
