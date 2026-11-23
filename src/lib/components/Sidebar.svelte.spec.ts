import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Conversation, Project, Settings } from '#lib/store/index.ts';
import Sidebar from './Sidebar.svelte';

// Plain stand-ins for the app's state modules and SvelteKit's $app modules, so
// the sidebar renders without IndexedDB or a router.
interface FakeState {
	projects: { list: Project[]; create: () => Promise<void> };
	conversations: { list: Conversation[]; remove: (id: string) => Promise<void> };
	goto: (url: string) => Promise<void>;
	live: {
		active: boolean;
		projectId: string | undefined;
		snapshot: { conversation?: { id: string }; muted?: boolean };
		reset: () => void;
		forget: (id: string) => void;
		start: (settings: Settings, project: Project) => Promise<void>;
	};
	settings: { ready: boolean; current: Pick<Settings, 'openaiKey'> };
	page: { params: Record<string, string> };
}

const state = vi.hoisted((): FakeState => ({
	projects: { list: [], create: () => Promise.resolve() },
	conversations: { list: [], remove: () => Promise.resolve() },
	goto: () => Promise.resolve(),
	live: {
		active: false,
		projectId: undefined,
		snapshot: {},
		reset: () => {},
		forget: () => {},
		start: () => Promise.resolve()
	},
	settings: { ready: true, current: { openaiKey: 'sk-test-key' } },
	page: { params: {} }
}));

vi.mock('#lib/state/projects.svelte.ts', () => ({ projects: state.projects }));
vi.mock('#lib/state/conversations.svelte.ts', () => ({ conversations: state.conversations }));
vi.mock('#lib/state/live.svelte.ts', () => ({ live: state.live }));
vi.mock('#lib/state/settings.svelte.ts', () => ({ settings: state.settings }));
vi.mock('$app/navigation', () => ({ goto: (url: string) => state.goto(url) }));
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
	state.conversations.remove = () => Promise.resolve();
	state.goto = () => Promise.resolve();
	state.live.active = false;
	state.live.projectId = undefined;
	state.live.snapshot = {};
	state.live.reset = () => {};
	state.live.forget = () => {};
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

describe('Sidebar delete conversation', () => {
	const deleteButton = (title: string) => screen.getByRole('button', { name: `Delete ${title}` });
	const confirmButton = () => screen.getByRole('button', { name: 'Delete' });
	const cancelButton = (title: string) =>
		screen.getByRole('button', { name: `Cancel deleting ${title}` });
	const open = (name = 'Alpha') => fireEvent.click(toggle(name));

	it('shows the icon on the selected card, and on the others only on hover or focus', () => {
		state.page.params = { id: 'c1' };
		render(Sidebar);

		// The selected card shows it all the time.
		expect(deleteButton('Alpha kickoff').classList.contains('opacity-0')).toBe(false);
		// The others hide it until the card is hovered or has focus.
		const other = deleteButton('Alpha follow-up');
		expect(other.classList.contains('opacity-0')).toBe(true);
		expect(other.classList.contains('group-hover/card:opacity-100')).toBe(true);
		expect(other.classList.contains('group-focus-within/card:opacity-100')).toBe(true);
		// Hidden by opacity only, so it is still in the DOM for keyboards and screen readers.
		expect(other.tagName).toBe('BUTTON');
		expect(other.hasAttribute('hidden')).toBe(false);
		expect(other.getAttribute('tabindex')).toBeNull();
	});

	it('puts the icon beside the link, not inside it, with a label and a title', async () => {
		render(Sidebar);
		await open();

		const link = screen.getByRole('link', { name: /Alpha kickoff/ });
		const button = deleteButton('Alpha kickoff');
		expect(link.contains(button)).toBe(false);
		expect(link.nextElementSibling).toBe(button);
		expect(button.getAttribute('title')).toBe('Delete conversation');
	});

	it('asks inline: confirm on the left, cancel where the icon was, no pop-up', async () => {
		const confirmSpy = vi.spyOn(window, 'confirm');
		const remove = vi.fn<(id: string) => Promise<void>>(() => Promise.resolve());
		state.conversations.remove = remove;
		const onnavigate = vi.fn();
		render(Sidebar, { onnavigate });
		await open();

		await fireEvent.click(deleteButton('Alpha kickoff'));

		const group = screen.getByRole('group', { name: 'Delete Alpha kickoff?' });
		const buttons = Array.from(group.querySelectorAll('button'));
		expect(buttons).toEqual([confirmButton(), cancelButton('Alpha kickoff')]);
		// The same card: the original icon is replaced, the others stay as they were.
		expect(screen.queryByRole('button', { name: 'Delete Alpha kickoff' })).toBeNull();
		expect(deleteButton('Alpha follow-up')).toBeTruthy();
		expect(confirmSpy).not.toHaveBeenCalled();
		expect(remove).not.toHaveBeenCalled();
		// Opening the question does not open the conversation.
		expect(onnavigate).not.toHaveBeenCalled();
		confirmSpy.mockRestore();
	});

	it('moves focus to cancel, and Cancel puts the card back unchanged', async () => {
		const remove = vi.fn<(id: string) => Promise<void>>(() => Promise.resolve());
		state.conversations.remove = remove;
		render(Sidebar);
		await open();
		await fireEvent.click(deleteButton('Alpha kickoff'));

		await waitFor(() => expect(document.activeElement).toBe(cancelButton('Alpha kickoff')));
		await fireEvent.click(cancelButton('Alpha kickoff'));

		expect(screen.queryByRole('group', { name: /Delete Alpha kickoff\?/ })).toBeNull();
		await waitFor(() => expect(document.activeElement).toBe(deleteButton('Alpha kickoff')));
		expect(remove).not.toHaveBeenCalled();
		expect(screen.getByRole('link', { name: /Alpha kickoff/ })).toBeTruthy();
	});

	it('cancels with Escape from either button', async () => {
		render(Sidebar);
		await open();
		await fireEvent.click(deleteButton('Alpha kickoff'));
		await waitFor(() => expect(document.activeElement).toBe(cancelButton('Alpha kickoff')));

		await fireEvent.keyDown(cancelButton('Alpha kickoff'), { key: 'Escape' });
		expect(screen.queryByRole('group', { name: /Delete Alpha kickoff\?/ })).toBeNull();

		await fireEvent.click(deleteButton('Alpha kickoff'));
		await fireEvent.keyDown(confirmButton(), { key: 'Escape' });
		expect(screen.queryByRole('group', { name: /Delete Alpha kickoff\?/ })).toBeNull();
		expect(deleteButton('Alpha kickoff')).toBeTruthy();
	});

	it('asks about one conversation at a time', async () => {
		render(Sidebar);
		await open();

		await fireEvent.click(deleteButton('Alpha kickoff'));
		await fireEvent.click(deleteButton('Alpha follow-up'));

		expect(screen.queryByRole('group', { name: 'Delete Alpha kickoff?' })).toBeNull();
		expect(screen.getByRole('group', { name: 'Delete Alpha follow-up?' })).toBeTruthy();
		expect(deleteButton('Alpha kickoff')).toBeTruthy();
	});

	it('deletes the conversation on confirm, without opening it', async () => {
		const remove = vi.fn<(id: string) => Promise<void>>(() => Promise.resolve());
		const goto = vi.fn(() => Promise.resolve());
		const onnavigate = vi.fn();
		state.conversations.remove = (id) => {
			state.conversations.list = state.conversations.list.filter((c) => c.id !== id);
			return remove(id);
		};
		state.goto = goto;
		render(Sidebar, { onnavigate });
		await open();
		await fireEvent.click(deleteButton('Alpha kickoff'));

		await fireEvent.click(confirmButton());

		expect(remove).toHaveBeenCalledExactlyOnceWith('c1');
		expect(onnavigate).not.toHaveBeenCalled();
		// Another conversation was on screen (none): nothing to navigate away from.
		expect(goto).not.toHaveBeenCalled();
	});

	it('leaves the page alone when another conversation is open, and moves focus on', async () => {
		state.page.params = { id: 'c2' };
		const goto = vi.fn(() => Promise.resolve());
		state.goto = goto;
		const list = [...state.conversations.list];
		state.conversations.remove = (id) => {
			state.conversations.list = list.filter((c) => c.id !== id);
			return Promise.resolve();
		};
		render(Sidebar);
		await fireEvent.click(deleteButton('Alpha kickoff'));
		await fireEvent.click(confirmButton());

		expect(goto).not.toHaveBeenCalled();
		expect(screen.getByRole('status').textContent).toBe('Deleted conversation Alpha kickoff.');
		await waitFor(() =>
			expect(document.activeElement).toBe(screen.getByRole('link', { name: /Alpha follow-up/ }))
		);
	});

	it('goes to the project when the open conversation is deleted', async () => {
		state.page.params = { id: 'c1' };
		const goto = vi.fn(() => Promise.resolve());
		state.goto = goto;
		render(Sidebar);
		await fireEvent.click(deleteButton('Alpha kickoff'));
		await fireEvent.click(confirmButton());

		await waitFor(() => expect(goto).toHaveBeenCalledExactlyOnceWith('/p/a'));
	});

	it('stays where it is when the user left the conversation while it was being deleted', async () => {
		state.page.params = { id: 'c1' };
		const goto = vi.fn(() => Promise.resolve());
		state.goto = goto;
		state.conversations.remove = () => {
			// The user opens another page before the delete finishes.
			state.page.params = {};
			return Promise.resolve();
		};
		render(Sidebar);
		await fireEvent.click(deleteButton('Alpha kickoff'));
		await fireEvent.click(confirmButton());

		await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/^Deleted/));
		expect(goto).not.toHaveBeenCalled();
	});

	it('keeps the card and says why when the delete fails', async () => {
		state.conversations.remove = () => Promise.reject(new Error('This conversation is running.'));
		render(Sidebar);
		await open();
		await fireEvent.click(deleteButton('Alpha kickoff'));
		await fireEvent.click(confirmButton());

		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toBe('This conversation is running.');
		expect(screen.getByRole('link', { name: /Alpha kickoff/ })).toBeTruthy();
		expect(screen.queryByRole('group', { name: /Delete Alpha kickoff\?/ })).toBeNull();
	});

	it('does not let the running conversation be deleted until it has stopped', async () => {
		const remove = vi.fn<(id: string) => Promise<void>>(() => Promise.resolve());
		state.conversations.remove = remove;
		state.live.active = true;
		state.live.projectId = 'a';
		state.live.snapshot = { conversation: { id: 'c2' } };
		render(Sidebar);

		const running = deleteButton('Alpha follow-up');
		expect(running.getAttribute('aria-disabled')).toBe('true');
		expect(running.getAttribute('title')).toBe('Stop the conversation to delete it');
		await fireEvent.click(running);
		expect(screen.queryByRole('group', { name: /Delete Alpha follow-up\?/ })).toBeNull();
		expect(remove).not.toHaveBeenCalled();
		// The other conversation of the project is not running and can go.
		expect(deleteButton('Alpha kickoff').getAttribute('aria-disabled')).toBe('false');
	});

	it('allows deleting a selected conversation while another one runs', async () => {
		state.page.params = { id: 'c1' };
		state.live.active = true;
		state.live.projectId = 'a';
		state.live.snapshot = { conversation: { id: 'c2' } };
		render(Sidebar);

		await fireEvent.click(deleteButton('Alpha kickoff'));

		expect(screen.getByRole('group', { name: 'Delete Alpha kickoff?' })).toBeTruthy();
	});

	it('allows deleting a conversation that has stopped, even if it is still the last one', async () => {
		state.live.active = false;
		state.live.projectId = 'a';
		state.live.snapshot = { conversation: { id: 'c2' } };
		render(Sidebar);
		await open();

		await fireEvent.click(deleteButton('Alpha follow-up'));

		expect(screen.getByRole('group', { name: 'Delete Alpha follow-up?' })).toBeTruthy();
	});
});

describe('Sidebar delete of the conversation the pane still shows', () => {
	it('tells the live state, so the pane and its summary let go of it', async () => {
		const forget = vi.fn();
		state.live.forget = forget;
		state.live.active = false;
		state.live.projectId = 'a';
		state.live.snapshot = { conversation: { id: 'c2' } };
		render(Sidebar);
		await fireEvent.click(toggle('Alpha'));
		await fireEvent.click(screen.getByRole('button', { name: 'Delete Alpha follow-up' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

		await waitFor(() => expect(forget).toHaveBeenCalledExactlyOnceWith('c2'));
	});

	it('does not tell it when the delete is refused', async () => {
		const forget = vi.fn();
		state.live.forget = forget;
		state.conversations.remove = () => Promise.reject(new Error('running'));
		render(Sidebar);
		await fireEvent.click(toggle('Alpha'));
		await fireEvent.click(screen.getByRole('button', { name: 'Delete Alpha kickoff' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

		await screen.findByRole('alert');
		expect(forget).not.toHaveBeenCalled();
	});

	it('explains the disabled icon of the running conversation to screen readers', () => {
		state.live.active = true;
		state.live.projectId = 'a';
		state.live.snapshot = { conversation: { id: 'c2' } };
		render(Sidebar);

		const button = screen.getByRole('button', { name: 'Delete Alpha follow-up' });
		const why = document.getElementById(button.getAttribute('aria-describedby') ?? '');
		expect(why?.textContent?.trim()).toBe('Stop the conversation to delete it.');
	});
});
