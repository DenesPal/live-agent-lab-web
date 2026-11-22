<script lang="ts">
	import type { ToolCall, TranscriptFragment } from '#lib/store/index.ts';

	let {
		fragments,
		toolCalls = [],
		live = false
	}: {
		fragments: readonly TranscriptFragment[];
		toolCalls?: readonly ToolCall[];
		live?: boolean;
	} = $props();

	type Entry =
		| { kind: 'utterance'; key: string; at: number; fragment: TranscriptFragment }
		| { kind: 'tool'; key: string; at: number; call: ToolCall };

	// Utterances and activity lines in time order (a tool call sits after the words that triggered it).
	const entries = $derived(
		[
			...fragments.map((f): Entry => ({
				kind: 'utterance',
				key: `u${f.seq}`,
				at: f.startMs,
				fragment: f
			})),
			...toolCalls.map((c): Entry => ({
				kind: 'tool',
				key: `t${c.callId}`,
				at: c.startMs,
				call: c
			}))
		].sort((a, b) => a.at - b.at || (a.kind === b.kind ? 0 : a.kind === 'utterance' ? -1 : 1))
	);

	let container: HTMLElement | undefined = $state();

	// Follow the conversation while it's live.
	$effect(() => {
		if (!live || !container) return;
		// Any growth, including an earlier utterance still streaming or a call finishing.
		void fragments.reduce((n, f) => n + f.text.length, 0);
		void toolCalls.map((c) => c.status).join();
		container.scrollTop = container.scrollHeight;
	});

	const label = (speaker: TranscriptFragment['speaker']) =>
		speaker === 'user' ? 'You' : 'Colleague';
	const icon: Record<ToolCall['status'], string> = { running: '⏳', done: '✓', error: '⚠' };
</script>

<div class="transcript" bind:this={container} aria-live={live ? 'polite' : 'off'}>
	{#each entries as entry (entry.key)}
		{#if entry.kind === 'utterance'}
			<p class={entry.fragment.speaker}>
				<span class="speaker">{label(entry.fragment.speaker)}</span>
				<span class="text">{entry.fragment.text}</span>
			</p>
		{:else}
			<p class="activity {entry.call.status}" title={entry.call.name}>
				<span aria-hidden="true">{icon[entry.call.status]}</span>
				{#if entry.call.status === 'error'}
					{entry.call.label.replace(/…$/, '')}: {entry.call.error ?? 'failed'}
				{:else}
					{entry.call.label}
				{/if}
			</p>
		{/if}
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
	.activity {
		font-size: 0.85rem;
		color: var(--fg-muted);
		border-left: 2px solid var(--border);
		padding-left: 0.6rem;
	}
	.activity.error {
		color: var(--danger);
		border-left-color: var(--danger);
	}
	.empty {
		color: var(--fg-muted);
	}
</style>
