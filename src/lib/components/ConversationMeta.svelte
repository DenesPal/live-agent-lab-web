<script lang="ts">
	// The read-only view's header line: date, length, end, and the estimated cost
	// with its breakdown (#88).
	import CostBreakdown from '#lib/components/CostBreakdown.svelte';
	import { costLabel, estimateCost } from '#lib/pricing.ts';
	import type { Conversation } from '#lib/store/index.ts';

	let { conversation }: { conversation: Conversation } = $props();
	const c = $derived(conversation);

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
			<span class="sr-only">Estimated cost:</span>
			{costLabel(cost)}
		</button>{/if}
</p>
{#if cost && costOpen}
	<CostBreakdown estimate={cost} id="cost-breakdown" />
{/if}
