<script lang="ts">
	import '../app.css';
	import favicon from '#lib/assets/favicon.svg';
	import MenuIcon from '@lucide/svelte/icons/menu';
	import Sidebar from '#lib/components/Sidebar.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { settings } from '#lib/state/settings.svelte.ts';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
	let menuOpen = $state(false);
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<title>Planning colleague</title>
</svelte:head>

<div class="flex h-dvh">
	<aside
		class={[
			'bg-sidebar text-sidebar-foreground border-sidebar-border w-68 shrink-0 border-r',
			'max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-10 max-md:shadow-lg max-md:transition-transform max-md:duration-150',
			!menuOpen && 'max-md:-translate-x-full'
		]}
	>
		<Sidebar onnavigate={() => (menuOpen = false)} />
	</aside>
	<div class="flex min-w-0 flex-1 flex-col overflow-y-auto">
		<Button
			variant="outline"
			size="sm"
			class="m-2 self-start md:hidden"
			aria-expanded={menuOpen}
			onclick={() => (menuOpen = !menuOpen)}
		>
			<MenuIcon aria-hidden="true" />
			Menu
		</Button>
		{#if settings.error}
			<p class="bg-warning text-warning-foreground m-0 px-4 py-2.5" role="alert">
				{settings.error} Nothing will be saved. Private windows and blocked site data cause this; if the
				app is open in another tab, close it and reload.
			</p>
		{/if}
		{@render children()}
	</div>
</div>
