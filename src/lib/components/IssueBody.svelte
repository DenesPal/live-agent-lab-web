<script lang="ts">
	import { renderMarkdown } from '#lib/markdown.ts';

	/** Model-written markdown (GitHub flavour). Shared by draft cards, issue cards and the reasoning model's answers (#116). */
	let { markdown }: { markdown: string } = $props();

	const html = $derived(markdown ? renderMarkdown(markdown) : '');
</script>

{#if html}
	<div class="body text-sm [overflow-wrap:anywhere]">
		<!-- eslint-disable-next-line svelte/no-at-html-tags -- renderMarkdown never emits raw HTML from its input and keeps only http(s) links (#lib/markdown.ts) -->
		{@html html}
	</div>
{/if}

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
		display: block;
		max-width: 100%;
		overflow-x: auto;
	}
	.body :global(:is(th, td)) {
		padding: 0.2rem 0.5rem;
		border: 1px solid var(--border);
	}
</style>
