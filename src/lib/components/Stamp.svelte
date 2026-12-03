<script lang="ts">
	import { clockAt, isoAt, seconds } from '#lib/time.ts';

	/**
	 * When something started (#157), as secondary text: `HH:MM:SS` on the local clock, and how long
	 * it took when it ended later. `ms` counts from the conversation's start, `startedAt`. Without
	 * the start there is nothing to show.
	 */
	let {
		startedAt,
		ms,
		tookMs,
		class: className = ''
	}: {
		startedAt?: number;
		ms: number;
		tookMs?: number;
		class?: string;
	} = $props();
</script>

{#if startedAt !== undefined}
	<time
		class={['text-muted-foreground text-xs whitespace-nowrap tabular-nums', className]}
		datetime={isoAt(startedAt, ms)}
		title={new Date(startedAt + ms).toLocaleString()}
	>
		{clockAt(startedAt, ms)}{tookMs !== undefined ? ` · ${seconds(tookMs)}` : ''}
	</time>
{/if}
