<script lang="ts">
	import type { TranscriptFragment } from '#lib/store/index.ts';

	let { fragments, live = false }: { fragments: readonly TranscriptFragment[]; live?: boolean } =
		$props();

	let container: HTMLElement | undefined = $state();

	// Follow the conversation while it's live.
	$effect(() => {
		if (!live || !container) return;
		// Any growth, including an earlier utterance still streaming.
		void fragments.reduce((n, f) => n + f.text.length, 0);
		container.scrollTop = container.scrollHeight;
	});

	const label = (speaker: TranscriptFragment['speaker']) =>
		speaker === 'user' ? 'You' : 'Colleague';
</script>

<div class="transcript" bind:this={container} aria-live={live ? 'polite' : 'off'}>
	{#each fragments as fragment (fragment.seq)}
		<p class={fragment.speaker}>
			<span class="speaker">{label(fragment.speaker)}</span>
			<span class="text">{fragment.text}</span>
		</p>
	{:else}
		<p class="empty">{live ? 'Listening… say something.' : 'No transcript.'}</p>
	{/each}
</div>

<style>
	.transcript {
		flex: 1;
		overflow-y: auto;
		padding: 1rem 0;
	}
	p {
		margin: 0 0 0.9rem;
		max-width: 46rem;
	}
	.speaker {
		display: block;
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--fg-muted);
		text-transform: uppercase;
		letter-spacing: 0.03em;
	}
	.user .text {
		color: var(--fg);
	}
	.assistant .speaker {
		color: var(--accent);
	}
	.empty {
		color: var(--fg-muted);
	}
</style>
