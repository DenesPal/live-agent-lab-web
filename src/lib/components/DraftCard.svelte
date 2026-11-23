<script lang="ts">
	import ExternalLinkIcon from '@lucide/svelte/icons/external-link';
	import { Badge } from '#lib/components/ui/badge/index.ts';
	import type { IssueDraft } from '#lib/store/index.ts';
	import IssueBody from './IssueBody.svelte';

	let { draft }: { draft: IssueDraft } = $props();

	const created = $derived(draft.status === 'created');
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
	<IssueBody markdown={draft.body} />
	{#if draft.labels.length}
		<ul class="mt-2 flex flex-wrap gap-1.5">
			{#each draft.labels as label (label)}<li>
					<Badge variant="outline" class="font-normal">{label}</Badge>
				</li>{/each}
		</ul>
	{/if}
</article>
