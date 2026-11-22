<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
</script>

<section>
	<h1>{page.status}</h1>
	<p>{page.error?.message ?? 'Something went wrong.'}</p>
	<p><a href={resolve('/')}>Back to the app</a> · <a href={resolve('/settings')}>Settings</a></p>
</section>

<style>
	section {
		max-width: 40rem;
		margin: 2rem auto;
		padding: 0 1rem;
	}
</style>
