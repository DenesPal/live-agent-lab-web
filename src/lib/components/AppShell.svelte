<script lang="ts">
	import PanelLeftCloseIcon from '@lucide/svelte/icons/panel-left-close';
	import PanelLeftOpenIcon from '@lucide/svelte/icons/panel-left-open';
	import { tick, type Snippet } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import Sidebar from '#lib/components/Sidebar.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { settings } from '#lib/state/settings.svelte.ts';
	import { ui } from '#lib/state/ui.svelte.ts';

	let { children }: { children: Snippet } = $props();

	/** Same breakpoint as the classes below: under it the sidebar is a drawer over the page. */
	const small = new MediaQuery('max-width: 720px');
	/** The drawer on small screens; it always starts closed and is not remembered. */
	let drawerOpen = $state(false);
	/** Wide screens remember the choice (#158). */
	const open = $derived(small.current ? drawerOpen : !ui.sidebarHidden);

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

<div class="flex h-dvh">
	<!-- Always mounted, so hiding it keeps its open histories; `inert` and `display: none` take it
	     out of the tab order while hidden. The page beside it is not touched by the toggle. -->
	<aside
		id="sidebar"
		inert={!open}
		class={[
			'bg-sidebar text-sidebar-foreground border-sidebar-border flex w-68 shrink-0 flex-col border-r',
			'max-[720px]:fixed max-[720px]:inset-y-0 max-[720px]:left-0 max-[720px]:z-10 max-[720px]:shadow-lg max-[720px]:transition-transform max-[720px]:duration-150 motion-reduce:transition-none',
			!open && 'max-[720px]:-translate-x-full min-[721px]:hidden'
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
	</aside>
	<div class="flex min-w-0 flex-1 flex-col overflow-y-auto">
		{#if !open}
			<Button
				bind:ref={showButton}
				variant="ghost"
				size="icon-sm"
				class="m-2 shrink-0 self-start"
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
			<p class="bg-warning text-warning-foreground m-0 px-4 py-2.5" role="alert">
				{settings.error} Nothing will be saved. Private windows and blocked site data cause this; if the
				app is open in another tab, close it and reload.
			</p>
		{/if}
		{@render children()}
	</div>
</div>
