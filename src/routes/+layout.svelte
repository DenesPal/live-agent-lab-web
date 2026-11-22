<script lang="ts">
	import '../app.css';
	import favicon from '#lib/assets/favicon.svg';
	import Sidebar from '#lib/components/Sidebar.svelte';
	import { settings } from '#lib/state/settings.svelte.ts';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
	let menuOpen = $state(false);
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<title>Planning colleague</title>
</svelte:head>

<div class="app">
	<aside class:open={menuOpen}>
		<Sidebar onnavigate={() => (menuOpen = false)} />
	</aside>
	<div class="main">
		<button
			class="menu"
			type="button"
			aria-expanded={menuOpen}
			onclick={() => (menuOpen = !menuOpen)}
		>
			☰ Menu
		</button>
		{#if settings.error}
			<p class="storage-error" role="alert">
				{settings.error} Nothing will be saved. Private windows and blocked site data cause this; if the
				app is open in another tab, close it and reload.
			</p>
		{/if}
		{@render children()}
	</div>
</div>

<style>
	.app {
		display: flex;
		height: 100vh;
		height: 100dvh;
	}
	aside {
		width: 17rem;
		flex-shrink: 0;
		background: var(--bg-sidebar);
		border-right: 1px solid var(--border);
	}
	.main {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		overflow-y: auto;
	}
	.menu {
		display: none;
	}
	.storage-error {
		margin: 0;
		padding: 0.6rem 1rem;
		background: var(--warning-bg);
		color: var(--warning-fg);
	}
	@media (max-width: 720px) {
		aside {
			position: fixed;
			inset: 0 auto 0 0;
			z-index: 10;
			transform: translateX(-100%);
			transition: transform 0.15s;
		}
		aside.open {
			transform: none;
		}
		.menu {
			display: block;
			margin: 0.5rem;
			align-self: flex-start;
		}
	}
</style>
