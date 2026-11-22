<script lang="ts">
	import { resolve } from '$app/paths';
	import Transcript from '#lib/components/Transcript.svelte';
	import { projects } from '#lib/state/projects.svelte.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const c = $derived(data.conversation);
	const project = $derived(projects.get(c.projectId));

	const format = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
	const duration = $derived(
		c.endedAt ? `${Math.max(1, Math.round((c.endedAt - c.startedAt) / 60000))} min` : 'not ended'
	);
	const endText: Record<string, string> = {
		stopped: 'Stopped',
		dropped: 'Connection lost',
		error: 'Ended with an error'
	};
</script>

<svelte:head>
	<title>{c.title ?? 'Conversation'} · Planning colleague</title>
</svelte:head>

<section class="pane">
	<header>
		{#if project}
			<p class="project">
				<a href={resolve('/p/[projectId]', { projectId: project.id })}>{project.name}</a>
			</p>
		{/if}
		<h1>{c.title ?? 'Conversation'}</h1>
		<p class="meta">
			{format.format(c.startedAt)} · {duration}{#if c.endReason}
				· {endText[c.endReason] ?? c.endReason}{/if} · read-only
		</p>
	</header>

	{#if c.summary}
		<p class="summary">{c.summary}</p>
	{/if}
	{#if c.error}
		<p class="error">{c.error}</p>
	{/if}

	<Transcript fragments={data.fragments} toolCalls={data.toolCalls} drafts={data.drafts} />
</section>

<style>
	.pane {
		display: flex;
		flex-direction: column;
		flex: 1;
		min-height: 0;
		max-width: 52rem;
		width: 100%;
		margin: 0 auto;
		padding: 1rem 1.5rem;
	}
	h1 {
		font-size: 1.3rem;
		margin: 0.5rem 0 0;
	}
	.project {
		margin: 0.5rem 0 0;
		font-size: 0.85rem;
	}
	.meta {
		margin: 0.25rem 0 0.5rem;
		color: var(--fg-muted);
		font-size: 0.85rem;
	}
	.summary {
		background: var(--bg-soft);
		border-radius: var(--radius);
		padding: 0.75rem 1rem;
	}
	.error {
		color: var(--danger);
	}
</style>
