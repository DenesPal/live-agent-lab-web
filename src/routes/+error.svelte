<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
</script>

<section class="mx-auto my-8 w-full max-w-160 px-4">
	<h1 class="text-2xl font-semibold tracking-tight">{page.status}</h1>
	<p class="mt-2">{page.error?.message ?? 'Something went wrong.'}</p>
	<p class="mt-4">
		<a href={resolve('/')}>Back to the app</a> · <a href={resolve('/settings')}>Settings</a>
	</p>
</section>
