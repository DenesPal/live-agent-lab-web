<script lang="ts">
	import type { IssueDraft } from '#lib/store/index.ts';
	import { renderMarkdown } from '#lib/markdown.ts';

	let { draft }: { draft: IssueDraft } = $props();

	const created = $derived(draft.status === 'created');
	const bodyHtml = $derived(draft.body ? renderMarkdown(draft.body) : '');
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
	{#if bodyHtml}
		<div class="body">
			<!-- eslint-disable-next-line svelte/no-at-html-tags -- renderMarkdown never emits raw HTML from its input and keeps only http(s) links (#lib/markdown.ts) -->
			{@html bodyHtml}
		</div>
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
		font-size: 0.9rem;
		overflow-wrap: anywhere;
	}
	/* The body is rendered markdown, so its elements need :global. */
	.body > :global(:first-child) {
		margin-top: 0;
	}
	.body > :global(:last-child) {
		margin-bottom: 0;
	}
	.body :global(:is(p, ul, ol, pre, blockquote, table)) {
		margin: 0 0 0.5rem;
	}
	.body :global(:is(h1, h2, h3, h4, h5, h6)) {
		font-size: 0.95rem;
		margin: 0.6rem 0 0.3rem;
	}
	.body :global(:is(ul, ol)) {
		padding-left: 1.4rem;
	}
	.body :global(li:has(> input[type='checkbox'], > p:first-child > input[type='checkbox'])) {
		list-style: none;
		margin-left: -1.2rem;
	}
	.body :global(input[type='checkbox']) {
		/* Undo the app-wide form input styles. */
		width: auto;
		padding: 0;
		margin: 0 0.35rem 0 0;
		vertical-align: -0.1rem;
	}
	.body :global(code) {
		font-size: 0.85em;
		padding: 0.05rem 0.25rem;
		border-radius: 4px;
		background: var(--bg);
	}
	.body :global(pre) {
		padding: 0.5rem 0.7rem;
		border-radius: var(--radius);
		border: 1px solid var(--border);
		background: var(--bg);
		overflow-x: auto;
	}
	.body :global(pre code) {
		padding: 0;
		background: none;
	}
	.body :global(blockquote) {
		padding-left: 0.7rem;
		border-left: 3px solid var(--border);
		color: var(--fg-muted);
	}
	.body :global(table) {
		border-collapse: collapse;
	}
	.body :global(:is(th, td)) {
		padding: 0.2rem 0.5rem;
		border: 1px solid var(--border);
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
