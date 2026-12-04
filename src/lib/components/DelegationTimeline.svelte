<script lang="ts">
	import type { DelegationTimeline } from '#lib/conversation/timeline.ts';
	import { seconds, signedSeconds } from '#lib/time.ts';

	/**
	 * When each step of one delegated turn happened, from the moment the work was handed over (#157),
	 * for comparing the delegation modes. A slim line that opens into the steps.
	 */
	let { timeline }: { timeline: DelegationTimeline } = $props();

	const summary = $derived(
		[
			timeline.replyMs !== undefined ? `reply ${seconds(timeline.replyMs)}` : undefined,
			timeline.voiceMs !== undefined ? `voice ${seconds(timeline.voiceMs)}` : undefined
		]
			.filter((part) => part !== undefined)
			.join(' · ')
	);
</script>

<details class="timeline text-muted-foreground mt-2 text-xs">
	<summary
		class="focus-visible:ring-ring/50 w-fit cursor-pointer rounded-sm outline-none focus-visible:ring-[3px]"
	>
		Timeline{summary ? ` · ${summary}` : ''}
	</summary>
	<ol class="mt-1.5 space-y-0.5">
		{#each timeline.steps as step (step.key)}
			<li class={['flex gap-3', step.failed && 'text-destructive']}>
				<span class="w-14 shrink-0 text-right tabular-nums">{signedSeconds(step.atMs)}</span>
				<span>
					{step.label}
					{#if step.tookMs !== undefined}
						<span class="whitespace-nowrap tabular-nums">· took {seconds(step.tookMs)}</span>
					{/if}
				</span>
			</li>
		{/each}
	</ol>
</details>
