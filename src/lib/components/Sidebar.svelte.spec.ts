import { fireEvent, render, screen } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Conversation, Project, Settings } from '#lib/store/index.ts';
import Sidebar from './Sidebar.svelte';

// Plain stand-ins for the app's state modules and SvelteKit's $app modules, so
// the sidebar renders without IndexedDB or a router.
interface FakeState {
	projects: { list: Project[]; create: () => Promise<void> };
	conversations: { list: Conversation[] };
	live: {
		active: boolean;
		projectId: string | undefined;
		snapshot: { conversation?: { id: string }; muted?: boolean };
		reset: () => void;
		start: (settings: Settings, project: Project) => Promise<void>;
	};
	settings: { ready: boolean; current: Pick<Settings, 'openaiKey'> };
	page: { params: Record<string, string> };
}

const state = vi.hoisted((): FakeState => ({
	projects: { list: [], create: () => Promise.resolve() },
	conversations: { list: [] },
	live: {
		active: false,
		projectId: undefined,
		snapshot: {},
		reset: () => {},
		start: () => Promise.resolve()
	},
	settings: { ready: true, current: { openaiKey: 'sk-test-key' } },
	page: { params: {} }
}));

vi.mock('#lib/state/projects.svelte.ts', () => ({ projects: state.projects }));
vi.mock('#lib/state/conversations.svelte.ts', () => ({ conversations: state.conversations }));
vi.mock('#lib/state/live.svelte.ts', () => ({ live: state.live }));
vi.mock('#lib/state/settings.svelte.ts', () => ({ settings: state.settings }));
vi.mock('$app/navigation', () => ({ goto: () => Promise.resolve() }));
vi.mock('$app/state', () => ({ page: state.page }));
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
	state.live.active = false;
	state.live.projectId = undefined;
	state.live.snapshot = {};
	state.live.reset = () => {};
	state.live.start = () => Promise.resolve();
	state.settings.ready = true;
	state.page.params = {};
});

// jsdom does not navigate; keep link clicks from trying.
document.addEventListener('click', (e) => e.preventDefault());

const history = (name: string) => screen.queryByRole('list', { name: `Conversations in ${name}` });
const toggle = (name: string) =>
	screen.getByRole('button', { name: new RegExp(`conversations in ${name}$`, 'i') });
const newConversation = (name: string) =>
	screen.getByRole('link', { name: `New conversation in ${name}` });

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

		const links = screen.getAllByRole('link', { name: /^New conversation in / });
		expect(links.map((a) => a.getAttribute('href'))).toEqual(['/p/a', '/p/b']);
		expect(links.every((a) => a.getAttribute('title') === 'New conversation')).toBe(true);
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

	it('puts New conversation first among the icons in the project header', () => {
		render(Sidebar);

		const header = newConversation('Alpha').parentElement;
		expect(header).not.toBeNull();
		const controls = Array.from(header?.children ?? []).map(
			(el) => el.getAttribute('aria-label') ?? el.textContent?.trim()
		);
		expect(controls).toEqual([
			'Show conversations in Alpha',
			'Alpha',
			'New conversation in Alpha',
			'Memory for Alpha',
			'Settings for Alpha'
		]);
		// The old row beneath the header is gone.
		expect(screen.queryByText('New conversation')).toBeNull();
	});

	it("keeps New conversation behaviour: resets that project's live view and closes the menu", async () => {
		const reset = vi.fn();
		const onnavigate = vi.fn();
		state.live.projectId = 'a';
		state.live.reset = reset;
		render(Sidebar, { onnavigate });

		const alpha = newConversation('Alpha');
		const beta = newConversation('Beta');
		await fireEvent.click(beta);
		expect(reset).not.toHaveBeenCalled();
		expect(onnavigate).toHaveBeenCalledTimes(1);

		await fireEvent.click(alpha);
		expect(reset).toHaveBeenCalledTimes(1);
		expect(onnavigate).toHaveBeenCalledTimes(2);
	});

	it('starts the conversation when New conversation is pressed', async () => {
		const start = vi.fn(() => Promise.resolve());
		const onnavigate = vi.fn();
		state.live.start = start;
		render(Sidebar, { onnavigate });

		await fireEvent.click(newConversation('Beta'));

		expect(start).toHaveBeenCalledTimes(1);
		expect(start).toHaveBeenCalledWith(state.settings.current, state.projects.list[1]);
		expect(onnavigate).toHaveBeenCalledTimes(1);
	});

	it('resets the old view before it starts a new conversation', async () => {
		const calls: string[] = [];
		state.live.projectId = 'a';
		state.live.reset = () => calls.push('reset');
		state.live.start = () => {
			calls.push('start');
			return Promise.resolve();
		};
		render(Sidebar);

		await fireEvent.click(newConversation('Alpha'));

		expect(calls).toEqual(['reset', 'start']);
	});

	it('only opens the screen when the settings are not ready', async () => {
		const start = vi.fn(() => Promise.resolve());
		const onnavigate = vi.fn();
		state.live.start = start;
		state.settings.ready = false;
		render(Sidebar, { onnavigate });

		await fireEvent.click(newConversation('Alpha'));

		expect(start).not.toHaveBeenCalled();
		expect(onnavigate).toHaveBeenCalledTimes(1);
	});

	it('does not start a second conversation while one is running', async () => {
		const start = vi.fn(() => Promise.resolve());
		state.live.start = start;
		state.live.active = true;
		state.live.projectId = 'a';
		render(Sidebar);

		// Alpha's button shows the running conversation, so it is labelled Live.
		await fireEvent.click(screen.getByRole('link', { name: 'Live conversation in Alpha' }));
		await fireEvent.click(newConversation('Beta'));

		expect(start).not.toHaveBeenCalled();
	});

	it('starts nothing on a modified click that opens a new tab', async () => {
		const start = vi.fn(() => Promise.resolve());
		const reset = vi.fn();
		const onnavigate = vi.fn();
		state.live.start = start;
		state.live.reset = reset;
		state.live.projectId = 'a';
		render(Sidebar, { onnavigate });

		const button = newConversation('Alpha');
		await fireEvent.click(button, { ctrlKey: true });
		await fireEvent.click(button, { metaKey: true });
		await fireEvent.click(button, { shiftKey: true });
		await fireEvent.click(button, { button: 1 });

		expect(start).not.toHaveBeenCalled();
		expect(reset).not.toHaveBeenCalled();
		expect(onnavigate).not.toHaveBeenCalled();
	});

	it('keeps the project name as it was: it opens the screen without starting', async () => {
		const start = vi.fn(() => Promise.resolve());
		const reset = vi.fn();
		const onnavigate = vi.fn();
		state.live.start = start;
		state.live.reset = reset;
		state.live.projectId = 'a';
		render(Sidebar, { onnavigate });

		const name = screen.getByRole('link', { name: 'Alpha' });
		expect(name.getAttribute('href')).toBe('/p/a');
		await fireEvent.click(name);

		expect(start).not.toHaveBeenCalled();
		expect(reset).toHaveBeenCalledTimes(1);
		expect(onnavigate).toHaveBeenCalledTimes(1);
	});

	it('opens the history holding the conversation on screen', () => {
		state.page.params = { id: 'c3' };
		render(Sidebar);

		expect(toggle('Beta').getAttribute('aria-expanded')).toBe('true');
		expect(screen.getByRole('link', { name: /Beta planning/ })).toBeTruthy();
		expect(toggle('Alpha').getAttribute('aria-expanded')).toBe('false');
	});

	it('opens the history holding the live conversation, and it can still be collapsed', async () => {
		state.live.active = true;
		state.live.snapshot = { conversation: { id: 'c2' } };
		render(Sidebar);

		expect(toggle('Alpha').getAttribute('aria-expanded')).toBe('true');
		expect(screen.getByRole('link', { name: /live/ }).getAttribute('href')).toBe('/p/a');
		expect(toggle('Beta').getAttribute('aria-expanded')).toBe('false');

		await fireEvent.click(toggle('Alpha'));
		expect(toggle('Alpha').getAttribute('aria-expanded')).toBe('false');
	});

	it('marks the live conversation as muted while the mic is muted', () => {
		state.live.active = true;
		state.live.snapshot = { conversation: { id: 'c2' }, muted: true };
		render(Sidebar);

		expect(screen.getByRole('link', { name: /live \(muted\)/ })).toBeTruthy();
	});
});

describe('Sidebar live conversation button', () => {
	const isLive = (a: HTMLElement) => a.classList.contains('bg-destructive');
	const liveConversation = (name: string) =>
		screen.getByRole('link', { name: `Live conversation in ${name}` });

	it("takes the Stop button's color only next to the live conversation's project", () => {
		state.live.active = true;
		state.live.projectId = 'a';
		state.live.snapshot = { conversation: { id: 'c2' } };
		render(Sidebar);

		expect(isLive(liveConversation('Alpha'))).toBe(true);
		expect(liveConversation('Alpha').classList.contains('bg-primary/10')).toBe(false);
		expect(liveConversation('Alpha').getAttribute('title')).toBe('Live conversation');
		expect(screen.queryByRole('link', { name: 'New conversation in Alpha' })).toBeNull();
		expect(isLive(newConversation('Beta'))).toBe(false);
		expect(newConversation('Beta').classList.contains('bg-primary/10')).toBe(true);
		expect(newConversation('Beta').getAttribute('title')).toBe('New conversation');
	});

	it('stays tinted when nothing runs, even if the last conversation was here', () => {
		state.live.projectId = 'a';
		render(Sidebar);

		expect(isLive(newConversation('Alpha'))).toBe(false);
		expect(newConversation('Alpha').classList.contains('bg-primary/10')).toBe(true);
		expect(newConversation('Alpha').getAttribute('title')).toBe('New conversation');
	});

	it('drops the live color when the conversation ends', () => {
		// A reactive stand-in, so the sidebar sees the conversation end.
		const run = $state({ active: true });
		Object.defineProperty(state.live, 'active', {
			get: () => run.active,
			configurable: true,
			enumerable: true
		});
		try {
			state.live.projectId = 'a';
			render(Sidebar);
			expect(isLive(liveConversation('Alpha'))).toBe(true);

			run.active = false;
			flushSync();
			expect(isLive(newConversation('Alpha'))).toBe(false);
			expect(newConversation('Alpha').getAttribute('title')).toBe('New conversation');
		} finally {
			Object.defineProperty(state.live, 'active', {
				value: false,
				writable: true,
				configurable: true,
				enumerable: true
			});
		}
	});
});

describe('Sidebar conversation labels', () => {
	it('shows the title, and the date when there is none', async () => {
		state.conversations.list = [
			conversation('c1', 'a', 'Beta launch date'),
			{ id: 'c2', projectId: 'a', startedAt: 0, endedAt: 1, endReason: 'stopped' },
			{ id: 'c3', projectId: 'a', title: '  ', startedAt: 0, endedAt: 1, endReason: 'stopped' }
		];
		render(Sidebar);
		await fireEvent.click(toggle('Alpha'));

		const links = screen
			.getAllByRole('link')
			.filter((l) => l.getAttribute('href')?.startsWith('/c/'));
		const labels = links.map((l) => l.querySelector('.title')?.textContent);
		expect(labels[0]).toBe('Beta launch date');
		expect(labels[1]).toMatch(/^Conversation /);
		expect(labels[2]).toMatch(/^Conversation /);
	});
});
