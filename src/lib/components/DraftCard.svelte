<script lang="ts">
	import type { IssueDraft } from '#lib/store/index.ts';

	let { draft }: { draft: IssueDraft } = $props();

	const created = $derived(draft.status === 'created');
</script>

<article class={['card', draft.status]} aria-label="Issue draft {draft.id}: {draft.title}">
	<header>
		<span class="repo">{draft.repo}</span>
		{#if created}
			{#if draft.url}
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- external GitHub link -->
				<a class="badge" href={draft.url} target="_blank" rel="noopener noreferrer">
					Created{draft.number ? ` #${draft.number}` : ''} ↗
				</a>
			{:else}
				<span class="badge">Created{draft.number ? ` #${draft.number}` : ''}</span>
			{/if}
		{:else}
			<span class="badge">Draft {draft.id}</span>
		{/if}
	</header>
	<h3>{draft.title}</h3>
	{#if draft.body}
		<!-- Markdown shown as written (no HTML rendering of model output). -->
		<p class="body">{draft.body}</p>
	{/if}
	{#if draft.labels.length}
		<ul class="labels">
			{#each draft.labels as label (label)}<li>{label}</li>{/each}
		</ul>
	{/if}
</article>

<style>
	.card {
		max-width: 46rem;
		margin: 0 0 0.9rem;
		padding: 0.75rem 1rem;
		border: 1px solid var(--border);
		border-left: 3px solid var(--fg-muted);
		border-radius: var(--radius);
		background: var(--bg-soft);
	}
	.card.created {
		border-left-color: var(--accent);
	}
	header {
		display: flex;
		justify-content: space-between;
		gap: 0.5rem;
		font-size: 0.8rem;
		color: var(--fg-muted);
	}
	.badge {
		font-weight: 600;
	}
	.created .badge {
		color: var(--accent);
	}
	h3 {
		font-size: 1rem;
		margin: 0.3rem 0;
	}
	.body {
		white-space: pre-wrap;
		font-size: 0.9rem;
		margin: 0;
		overflow-wrap: anywhere;
	}
	.labels {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
		list-style: none;
		padding: 0;
		margin: 0.5rem 0 0;
	}
	.labels li {
		font-size: 0.75rem;
		padding: 0.1rem 0.5rem;
		border-radius: 999px;
		border: 1px solid var(--border);
	}
</style>
