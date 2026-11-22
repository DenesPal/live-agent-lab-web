<script lang="ts">
	import { resolve } from '$app/paths';
	import { settings } from '#lib/state/settings.svelte.ts';
</script>

<main>
	<h1>Planning colleague</h1>
	{#if settings.ready}
		<p>Ready. Conversations arrive in the next step.</p>
	{:else}
		<p>
			Add your {settings.missing.join(', ')} in <a href={resolve('/settings')}>Settings</a> to start.
		</p>
	{/if}
	<p><a href={resolve('/settings')}>Settings</a></p>
</main>

<style>
	main {
		max-width: 40rem;
		margin: 3rem auto;
		padding: 0 1rem;
	}
</style>
