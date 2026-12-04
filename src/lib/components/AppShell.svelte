<script lang="ts">
	import PanelLeftCloseIcon from '@lucide/svelte/icons/panel-left-close';
	import PanelLeftOpenIcon from '@lucide/svelte/icons/panel-left-open';
	import { tick, type Snippet } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import Sidebar from '#lib/components/Sidebar.svelte';
	import SidebarResizer from '#lib/components/SidebarResizer.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { settings } from '#lib/state/settings.svelte.ts';
	import { ui } from '#lib/state/ui.svelte.ts';
	import { SIDEBAR_WIDTH_MAX, SIDEBAR_WIDTH_MIN } from '#lib/store/index.ts';

	let { children }: { children: Snippet } = $props();

	/**
	 * The same split as the `max-[721px]:` and `min-[721px]:` classes below (under 721px, and 721px
	 * and up), so no width falls between them: there the sidebar is a drawer over the page.
	 */
	const small = new MediaQuery('(width < 721px)');
	/** The drawer on small screens; it always starts closed and is not remembered. */
	let drawerOpen = $state(false);
	/** Wide screens remember the choice (#158). */
	// Growing out of the small layout closes the drawer, so shrinking again doesn't bring it back.
	$effect(() => {
		if (!small.current) drawerOpen = false;
	});
	const open = $derived(small.current ? drawerOpen : !ui.sidebarHidden);

	/** The sidebar never takes more than half the window, however wide it was made on a bigger one. */
	let windowWidth = $state(1280);
	const maxWidth = $derived(
		Math.max(SIDEBAR_WIDTH_MIN, Math.min(SIDEBAR_WIDTH_MAX, Math.floor(windowWidth / 2)))
	);
	/** The remembered width, held to what fits now; a smaller window doesn't overwrite it. */
	const width = $derived(Math.min(ui.sidebarWidth, maxWidth));

	let hideButton: HTMLButtonElement | null = $state(null);
	let showButton: HTMLButtonElement | null = $state(null);

	/** Flips the sidebar, then hands focus to the button that took over, so it isn't lost. */
	async function toggle() {
		const willOpen = !open;
		if (small.current) drawerOpen = willOpen;
		else void ui.setSidebarHidden(!willOpen);
		await tick();
		(willOpen ? hideButton : showButton)?.focus();
	}
</script>

<svelte:window bind:innerWidth={windowWidth} />

<div class="flex h-dvh">
	<!-- Always mounted, so hiding it keeps its open histories; `inert` and `display: none` take it
	     out of the tab order while hidden. The page beside it is not touched by the toggle. -->
	<aside
		id="sidebar"
		inert={!open}
		style:width={small.current ? undefined : `${width}px`}
		class={[
			'bg-sidebar text-sidebar-foreground border-sidebar-border flex w-68 shrink-0 flex-col border-r min-[721px]:relative',
			'max-[721px]:fixed max-[721px]:inset-y-0 max-[721px]:left-0 max-[721px]:z-10 max-[721px]:shadow-lg max-[721px]:transition-transform max-[721px]:duration-150 motion-reduce:transition-none',
			!open && 'max-[721px]:-translate-x-full min-[721px]:hidden'
		]}
	>
		<div class="flex shrink-0 justify-end px-3 pt-2">
			<Button
				bind:ref={hideButton}
				variant="ghost"
				size="icon-sm"
				aria-label="Hide sidebar"
				title="Hide sidebar"
				aria-expanded={open}
				aria-controls="sidebar"
				onclick={toggle}
			>
				<PanelLeftCloseIcon aria-hidden="true" />
			</Button>
		</div>
		<div class="min-h-0 flex-1">
			<Sidebar onnavigate={() => (drawerOpen = false)} />
		</div>
		{#if !small.current}
			<SidebarResizer
				{width}
				max={maxWidth}
				onresize={(w: number) => void ui.setSidebarWidth(w, false)}
				oncommit={() => void ui.save()}
			/>
		{/if}
	</aside>
	<div class={['flex min-w-0 flex-1 flex-col overflow-y-auto', !open && 'min-[721px]:pl-8']}>
		<!-- Wide screens: floats in the left margin, which the page makes room for (`pl-8` above), so
		     hiding the sidebar costs width, not height. Small screens: its own row, as the Menu button was. -->
		{#if !open}
			<Button
				bind:ref={showButton}
				variant="ghost"
				size="icon-sm"
				class="m-2 shrink-0 self-start min-[721px]:fixed min-[721px]:top-3 min-[721px]:left-2 min-[721px]:z-10 min-[721px]:m-0"
				aria-label="Show sidebar"
				title="Show sidebar"
				aria-expanded={open}
				aria-controls="sidebar"
				onclick={toggle}
			>
				<PanelLeftOpenIcon aria-hidden="true" />
			</Button>
		{/if}
		{#if settings.error}
			<p
				class={[
					'bg-warning text-warning-foreground m-0 px-4 py-2.5',
					// Spans the whole width again, over the column's left padding.
					!open && 'min-[721px]:-ml-8 min-[721px]:pl-12'
				]}
				role="alert"
			>
				{settings.error} Nothing will be saved. Private windows and blocked site data cause this; if the
				app is open in another tab, close it and reload.
			</p>
		{/if}
		{@render children()}
	</div>
</div>
