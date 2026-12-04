<script lang="ts">
	import CircleDotIcon from '@lucide/svelte/icons/circle-dot';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import ExternalLinkIcon from '@lucide/svelte/icons/external-link';
	import { Badge } from '#lib/components/ui/badge/index.ts';
	import type { IssueCard } from '#lib/store/index.ts';
	import IssueBody from './IssueBody.svelte';
	import Stamp from './Stamp.svelte';

	/** A real GitHub issue (#81): one the model read and showed, or created. Not a draft. */
	let { card, startedAt }: { card: IssueCard; startedAt?: number } = $props();

	const open = $derived(card.state === 'open');
</script>

<article
	class={[
		'card bg-card text-card-foreground mb-4 max-w-184 rounded-lg border border-l-[3px] px-4 py-3 shadow-xs',
		'issue',
		card.state,
		open ? 'border-l-primary' : 'border-l-muted-foreground'
	]}
	aria-label="GitHub issue {card.repo}#{card.number}: {card.title}"
>
	<header class="text-muted-foreground flex items-center justify-between gap-2 text-xs">
		<span class="flex min-w-0 items-baseline gap-2">
			<span class="min-w-0 truncate font-mono">{card.repo}</span>
			<Stamp {startedAt} ms={card.atMs} class="shrink-0" />
		</span>
		<span class="flex shrink-0 items-center gap-1.5">
			{#if card.origin === 'created'}
				<Badge variant="secondary">Created</Badge>
			{/if}
			<Badge variant={open ? 'default' : 'secondary'} class="state">
				{#if open}
					<CircleDotIcon aria-hidden="true" />Open
				{:else}
					<CircleCheckIcon aria-hidden="true" />Closed
				{/if}
			</Badge>
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- external GitHub link -->
			<Badge
				variant="outline"
				href={card.url}
				target="_blank"
				rel="noopener noreferrer"
				aria-label="Open issue #{card.number} on GitHub"
			>
				#{card.number}
				<ExternalLinkIcon aria-hidden="true" />
			</Badge>
		</span>
	</header>
	<h3 class="my-1.5 text-base font-semibold">{card.title}</h3>
	{#if card.author || card.assignees.length}
		<p class="text-muted-foreground mb-1.5 text-xs">
			{#if card.author}Opened by {card.author}{/if}
			{#if card.author && card.assignees.length}·{/if}
			{#if card.assignees.length}Assigned to {card.assignees.join(', ')}{/if}
		</p>
	{/if}
	<IssueBody markdown={card.body} />
	{#if card.labels.length}
		<ul class="mt-2 flex flex-wrap gap-1.5">
			{#each card.labels as label, i (i)}<li>
					<Badge variant="outline" class="font-normal">{label}</Badge>
				</li>{/each}
		</ul>
	{/if}
</article>
