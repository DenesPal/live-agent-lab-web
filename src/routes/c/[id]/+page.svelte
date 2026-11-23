<script lang="ts">
	import { invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import CostBreakdown from '#lib/components/CostBreakdown.svelte';
	import Transcript from '#lib/components/Transcript.svelte';
	import { costLabel, estimateCost } from '#lib/pricing.ts';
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
	const meta = $derived(
		[
			format.format(c.startedAt),
			duration,
			c.endReason && (endText[c.endReason] ?? c.endReason),
			'read-only'
		]
			.filter(Boolean)
			.join(' · ')
	);
	const cost = $derived(estimateCost(c));
	// Per conversation, so opening another one starts with the breakdown closed.
	let costOpenFor = $state<string | undefined>();
	const costOpen = $derived(costOpenFor === c.id);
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
			<!-- Joined in script: Svelte drops the whitespace at the start of a block. -->
			{meta}{cost ? ' · ' : ''}{#if cost}<button
					type="button"
					class="hover:text-foreground cursor-pointer underline decoration-dotted underline-offset-4"
					aria-expanded={costOpen}
					aria-controls="cost-breakdown"
					title="Estimated cost; show the breakdown"
					onclick={() => (costOpenFor = costOpen ? undefined : c.id)}
				>
					<span class="sr-only">Estimated cost: </span>{costLabel(cost)}
				</button>{/if}
		</p>
		{#if cost && costOpen}
			<CostBreakdown estimate={cost} id="cost-breakdown" />
		{/if}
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
