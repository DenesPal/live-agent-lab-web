<script lang="ts">
	import ExternalLinkIcon from '@lucide/svelte/icons/external-link';
	import { Badge } from '#lib/components/ui/badge/index.ts';
	import type { IssueDraft } from '#lib/store/index.ts';
	import { renderMarkdown } from '#lib/markdown.ts';

	let { draft }: { draft: IssueDraft } = $props();

	const created = $derived(draft.status === 'created');
	const bodyHtml = $derived(draft.body ? renderMarkdown(draft.body) : '');
</script>

<article
	class={[
		'card bg-card text-card-foreground mb-4 max-w-184 rounded-lg border border-l-[3px] px-4 py-3 shadow-xs',
		draft.status,
		created ? 'border-l-primary' : 'border-l-muted-foreground'
	]}
	aria-label="Issue draft {draft.id}: {draft.title}"
>
	<header class="text-muted-foreground flex items-center justify-between gap-2 text-xs">
		<span class="font-mono">{draft.repo}</span>
		{#if created}
			{#if draft.url}
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- external GitHub link -->
				<Badge href={draft.url} target="_blank" rel="noopener noreferrer">
					Created{draft.number ? ` #${draft.number}` : ''}
					<ExternalLinkIcon aria-hidden="true" />
				</Badge>
			{:else}
				<Badge>Created{draft.number ? ` #${draft.number}` : ''}</Badge>
			{/if}
		{:else}
			<Badge variant="secondary">Draft {draft.id}</Badge>
		{/if}
	</header>
	<h3 class="my-1.5 text-base font-semibold">{draft.title}</h3>
	{#if bodyHtml}
		<div class="body text-sm [overflow-wrap:anywhere]">
			<!-- eslint-disable-next-line svelte/no-at-html-tags -- renderMarkdown never emits raw HTML from its input and keeps only http(s) links (#lib/markdown.ts) -->
			{@html bodyHtml}
		</div>
	{/if}
	{#if draft.labels.length}
		<ul class="mt-2 flex flex-wrap gap-1.5">
			{#each draft.labels as label (label)}<li>
					<Badge variant="outline" class="font-normal">{label}</Badge>
				</li>{/each}
		</ul>
	{/if}
</article>

<style>
	/* The body is rendered markdown, so its elements need :global. Tailwind's preflight resets
	   margins, heading sizes and list markers, so they are set here. */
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
		font-weight: 600;
		margin: 0.6rem 0 0.3rem;
	}
	.body :global(:is(ul, ol)) {
		padding-left: 1.4rem;
	}
	.body :global(ul) {
		list-style: disc;
	}
	.body :global(ol) {
		list-style: decimal;
	}
	.body :global(li:has(> input[type='checkbox'], > p:first-child > input[type='checkbox'])) {
		list-style: none;
		margin-left: -1.2rem;
	}
	.body :global(input[type='checkbox']) {
		margin: 0 0.35rem 0 0;
		vertical-align: -0.1rem;
		accent-color: var(--primary);
	}
	.body :global(code) {
		font-family: var(--font-mono);
		font-size: 0.85em;
		padding: 0.05rem 0.25rem;
		border-radius: calc(var(--radius) - 6px);
		background: var(--muted);
	}
	.body :global(pre) {
		padding: 0.5rem 0.7rem;
		border-radius: calc(var(--radius) - 2px);
		border: 1px solid var(--border);
		background: var(--muted);
		overflow-x: auto;
	}
	.body :global(pre code) {
		padding: 0;
		background: none;
	}
	.body :global(blockquote) {
		padding-left: 0.7rem;
		border-left: 3px solid var(--border);
		color: var(--muted-foreground);
	}
	.body :global(table) {
		border-collapse: collapse;
	}
	.body :global(:is(th, td)) {
		padding: 0.2rem 0.5rem;
		border: 1px solid var(--border);
	}
</style>
