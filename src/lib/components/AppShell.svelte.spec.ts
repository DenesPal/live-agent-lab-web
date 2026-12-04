import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { createRawSnippet, flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ui } from '#lib/state/ui.svelte.ts';
import { createMemoryStore } from '#lib/store/memory.ts';
import { setStoreForTesting, type Store } from '#lib/store/index.ts';
import AppShell from './AppShell.svelte';

// Plain stand-ins for the sidebar's state modules and SvelteKit's $app modules.
const state = vi.hoisted(() => ({
	settings: { ready: true, error: undefined as string | undefined, current: { openaiKey: 'k' } }
}));
vi.mock('#lib/state/projects.svelte.ts', () => ({
	projects: {
		list: [{ id: 'a', name: 'Alpha', repos: [], instructions: '', createdAt: 0 }],
		create: () => Promise.resolve()
	}
}));
vi.mock('#lib/state/conversations.svelte.ts', () => ({
	conversations: {
		list: [{ id: 'c1', projectId: 'a', title: 'Kickoff', startedAt: 0, endedAt: 1 }],
		remove: () => Promise.resolve()
	}
}));
vi.mock('#lib/state/live.svelte.ts', () => ({
	live: {
		active: false,
		projectId: undefined,
		snapshot: {},
		reset: () => {},
		forget: () => {},
		start: () => Promise.resolve()
	}
}));
vi.mock('#lib/state/settings.svelte.ts', () => ({ settings: state.settings }));
vi.mock('$app/navigation', () => ({ goto: () => Promise.resolve() }));
vi.mock('$app/state', () => ({ page: { params: {} } }));
vi.mock('$app/paths', () => ({
	resolve: (route: string, params: Record<string, string> = {}) =>
		route.replace(/\[(\w+)\]/g, (_, key: string) => params[key] ?? '')
}));

/** A controllable `matchMedia`: jsdom has none. */
function stubScreen(small: boolean) {
	let matches = small;
	const listeners = new Set<(e: Event) => void>();
	vi.stubGlobal('matchMedia', (media: string) => ({
		media,
		get matches() {
			return matches;
		},
		addEventListener: (_: string, fn: (e: Event) => void) => listeners.add(fn),
		removeEventListener: (_: string, fn: (e: Event) => void) => listeners.delete(fn)
	}));
	return (next: boolean) => {
		matches = next;
		for (const fn of listeners) fn(new Event('change'));
		flushSync();
	};
}

/** Counts how often the page content is created and destroyed. */
function pageContent() {
	const seen = { mounted: 0, destroyed: 0 };
	const children = createRawSnippet(() => ({
		render: () => '<div data-testid="conversation">live conversation</div>',
		setup: () => {
			seen.mounted++;
			return () => {
				seen.destroyed++;
			};
		}
	}));
	return { seen, children };
}

let store: Store;
beforeEach(async () => {
	store = createMemoryStore();
	setStoreForTesting(store);
	ui.forget();
	ui.loaded = false;
	await ui.load();
	state.settings.error = undefined;
	stubScreen(false);
});
afterEach(() => {
	vi.unstubAllGlobals();
	setStoreForTesting(undefined);
});

const hide = () => screen.getByLabelText('Hide sidebar');
const show = () => screen.queryByLabelText('Show sidebar');
const aside = (container: HTMLElement) => container.querySelector('aside');
// jsdom has no `inert`: Svelte then leaves a plain property or an attribute, depending on the version.
const inert = (container: HTMLElement) => {
	const el = aside(container);
	return el?.inert === true || el?.hasAttribute('inert') === true;
};

describe('AppShell sidebar toggle', () => {
	it('shows the sidebar with a Hide button by default', () => {
		const { container } = render(AppShell, { children: pageContent().children });

		expect(hide().getAttribute('aria-expanded')).toBe('true');
		expect(hide().getAttribute('aria-controls')).toBe(aside(container)?.id);
		expect(show()).toBeNull();
		expect(inert(container)).toBe(false);
		expect(screen.getByRole('navigation', { name: 'Projects and conversations' })).toBeTruthy();
	});

	it('hides the sidebar with its button and brings it back with the other one', async () => {
		const { container } = render(AppShell, { children: pageContent().children });

		await fireEvent.click(hide());
		expect(inert(container)).toBe(true);
		const open = show();
		expect(open?.getAttribute('aria-expanded')).toBe('false');
		expect(open?.getAttribute('aria-controls')).toBe(aside(container)?.id);

		await fireEvent.click(open as HTMLElement);
		expect(inert(container)).toBe(false);
		expect(show()).toBeNull();
	});

	it('works from the keyboard: the buttons are real buttons, and focus moves to the other one', async () => {
		render(AppShell, { children: pageContent().children });

		expect(hide().tagName).toBe('BUTTON');
		hide().focus();
		await fireEvent.click(hide()); // Enter and Space on a button click it.
		await waitFor(() => expect(document.activeElement).toBe(show()));
		expect(show()?.tagName).toBe('BUTTON');

		await fireEvent.click(show() as HTMLElement);
		await waitFor(() => expect(document.activeElement).toBe(hide()));
	});

	it('keeps the sidebar mounted while hidden, so its state survives', async () => {
		render(AppShell, { children: pageContent().children });
		const toggleHistory = () => screen.getByLabelText('Show conversations in Alpha');
		await fireEvent.click(toggleHistory());
		expect(screen.getByRole('link', { name: /Kickoff/ })).toBeTruthy();

		await fireEvent.click(hide());
		await fireEvent.click(show() as HTMLElement);
		expect(screen.getByRole('link', { name: /Kickoff/ })).toBeTruthy();
	});

	it('remembers the choice across reloads', async () => {
		const first = render(AppShell, { children: pageContent().children });
		await fireEvent.click(hide());
		await waitFor(async () => expect((await store.getUiPrefs()).sidebarHidden).toBe(true));
		first.unmount();

		// A reload: new in-memory state, same store.
		ui.forget();
		ui.loaded = false;
		await ui.load();
		const { container } = render(AppShell, { children: pageContent().children });
		expect(show()).not.toBeNull();
		expect(inert(container)).toBe(true);

		await fireEvent.click(show() as HTMLElement);
		await waitFor(async () => expect((await store.getUiPrefs()).sidebarHidden).toBe(false));
	});

	it('still toggles when the browser storage fails', async () => {
		store.saveUiPrefs = () => Promise.reject(new Error('blocked'));
		render(AppShell, { children: pageContent().children });

		await fireEvent.click(hide());
		expect(show()).not.toBeNull();
	});

	it('does not remount or touch the page content when toggling', async () => {
		const { seen, children } = pageContent();
		render(AppShell, { children });
		const content = screen.getByTestId('conversation');
		expect(seen).toEqual({ mounted: 1, destroyed: 0 });

		await fireEvent.click(hide());
		await fireEvent.click(show() as HTMLElement);
		await fireEvent.click(hide());

		expect(screen.getByTestId('conversation')).toBe(content);
		expect(seen).toEqual({ mounted: 1, destroyed: 0 });
	});
});

describe('AppShell on a small screen', () => {
	it('opens and closes the drawer with the same buttons, and does not remember it', async () => {
		stubScreen(true);
		const { container } = render(AppShell, { children: pageContent().children });

		// Closed at first, whatever the wide-screen choice is.
		expect(inert(container)).toBe(true);
		expect(show()?.getAttribute('aria-expanded')).toBe('false');

		await fireEvent.click(show() as HTMLElement);
		expect(inert(container)).toBe(false);
		expect(show()).toBeNull();
		await waitFor(() => expect(document.activeElement).toBe(hide()));

		await fireEvent.click(hide());
		expect(inert(container)).toBe(true);
		expect(ui.sidebarHidden).toBe(false);
		expect((await store.getUiPrefs()).sidebarHidden).toBe(false);
	});

	it('closes the drawer when a link in it is followed', async () => {
		stubScreen(true);
		const { container } = render(AppShell, { children: pageContent().children });
		await fireEvent.click(show() as HTMLElement);

		await fireEvent.click(screen.getByLabelText('New conversation in Alpha'));
		expect(inert(container)).toBe(true);
	});

	it('uses the wide-screen choice after the window grows', () => {
		const resize = stubScreen(true);
		const { container } = render(AppShell, { children: pageContent().children });
		expect(inert(container)).toBe(true);

		resize(false);
		expect(inert(container)).toBe(false);
	});

	it('closes the drawer when the window grows, so it does not return when it shrinks', async () => {
		const resize = stubScreen(true);
		const { container } = render(AppShell, { children: pageContent().children });
		await fireEvent.click(show() as HTMLElement);
		expect(inert(container)).toBe(false);

		resize(false);
		resize(true);
		expect(inert(container)).toBe(true);
	});
});

// jsdom does not navigate; keep link clicks from trying.
document.addEventListener('click', (e) => e.preventDefault());
