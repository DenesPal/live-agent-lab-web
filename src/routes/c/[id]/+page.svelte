<script lang="ts">
	import { invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import Transcript from '#lib/components/Transcript.svelte';
	import { live } from '#lib/state/live.svelte.ts';
	import { projects } from '#lib/state/projects.svelte.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const c = $derived(data.conversation);
	const project = $derived(projects.get(c.projectId));
	const hook = $derived(live.repaired[c.id]);
	// A startup summary of this conversation finished: show what it saved.
	$effect(() => {
		if (hook?.status === 'done' || hook?.status === 'error') void invalidate('app:conversation');
	});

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
	<title>{c.title?.trim() || 'Conversation'} · Planning colleague</title>
</svelte:head>

<section class="mx-auto flex min-h-0 w-full max-w-208 flex-1 flex-col px-6 py-4">
	<header>
		{#if project}
			<p class="mt-2 text-sm">
				<a href={resolve('/p/[projectId]', { projectId: project.id })}>{project.name}</a>
			</p>
		{/if}
		<h1 class="mt-1 text-2xl font-semibold tracking-tight">{c.title?.trim() || 'Conversation'}</h1>
		<p class="text-muted-foreground mt-1 mb-3 text-sm">
			{format.format(c.startedAt)} · {duration}{#if c.endReason}
				· {endText[c.endReason] ?? c.endReason}{/if} · read-only
		</p>
	</header>

	{#if hook && hook.status !== 'idle'}
		<p
			class={[
				'mb-2 text-sm',
				hook.status === 'error' ? 'text-destructive' : 'text-muted-foreground'
			]}
			role="status"
		>
			{#if hook.status === 'running'}
				Summarising this conversation and updating memory…
			{:else if hook.status === 'done'}
				{hook.summarySaved ? 'Summary saved.' : 'No summary came back.'}
				{hook.memoryUpdated ? 'Memory updated.' : 'Memory unchanged.'}
				{#if project}
					<a href={resolve('/p/[projectId]/memory', { projectId: project.id })}>Open memory</a>
				{/if}
			{:else}
				Couldn't summarise: {hook.message} The transcript is saved.
			{/if}
		</p>
	{/if}
	{#if c.summary}
		<p class="bg-muted mb-2 rounded-lg px-4 py-3">{c.summary}</p>
	{/if}
	{#if c.error}
		<p class="text-destructive mb-2">{c.error}</p>
	{/if}

	<Transcript fragments={data.fragments} toolCalls={data.toolCalls} drafts={data.drafts} />
</section>
