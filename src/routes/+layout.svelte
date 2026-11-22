<script lang="ts">
	import '../app.css';
	import favicon from '#lib/assets/favicon.svg';
	import { settings } from '#lib/state/settings.svelte.ts';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<title>Planning colleague</title>
</svelte:head>

{#if settings.error}
	<p class="storage-error" role="alert">
		{settings.error} Nothing will be saved. Private windows and blocked site data cause this; if the app
		is open in another tab, close it and reload.
	</p>
{/if}

{@render children()}

<style>
	.storage-error {
		margin: 0;
		padding: 0.6rem 1rem;
		background: var(--warning-bg);
		color: var(--warning-fg);
	}
</style>
