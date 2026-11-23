<script lang="ts">
	import type { IssueDraft, ToolCall, TranscriptFragment } from '#lib/store/index.ts';
	import { linkSources } from '#lib/tools/web-search.ts';
	import DraftCard from './DraftCard.svelte';

	let {
		fragments,
		toolCalls = [],
		drafts = [],
		live = false,
		muted = false
	}: {
		fragments: readonly TranscriptFragment[];
		toolCalls?: readonly ToolCall[];
		drafts?: readonly IssueDraft[];
		live?: boolean;
		/** The mic is muted: the empty state shouldn't invite talking. */
		muted?: boolean;
	} = $props();

	type Entry =
		| { kind: 'utterance'; key: string; at: number; fragment: TranscriptFragment }
		| { kind: 'tool'; key: string; at: number; call: ToolCall }
		| { kind: 'draft'; key: string; at: number; draft: IssueDraft };

	const order: Record<Entry['kind'], number> = { utterance: 0, tool: 1, draft: 2 };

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
			})),
			...drafts.map((d): Entry => ({ kind: 'draft', key: `d${d.id}`, at: d.atMs, draft: d }))
		].sort((a, b) => a.at - b.at || order[a.kind] - order[b.kind])
	);

	let container: HTMLElement | undefined = $state();

	// Follow the conversation while it's live.
	$effect(() => {
		if (!live || !container) return;
		// Any growth, including an earlier utterance still streaming or a call finishing.
		void fragments.reduce((n, f) => n + f.text.length, 0);
		void toolCalls.map((c) => c.status).join();
		void drafts.map((d) => d.status).join();
		container.scrollTop = container.scrollHeight;
	});

	const label = (speaker: TranscriptFragment['speaker']) =>
		speaker === 'user' ? 'You' : 'Colleague';
	/** Between source links; an expression, so the spaces survive whitespace trimming. */
	const SEPARATOR = ' · ';
	const icon: Record<ToolCall['status'], string> = { running: '⏳', done: '✓', error: '⚠' };
</script>

<div class="transcript" bind:this={container} aria-live={live ? 'polite' : 'off'}>
	{#each entries as entry (entry.key)}
		{#if entry.kind === 'utterance'}
			<p class={entry.fragment.speaker}>
				<span class="speaker">{label(entry.fragment.speaker)}</span>
				<span class="text">{entry.fragment.text}</span>
			</p>
		{:else if entry.kind === 'draft'}
			<DraftCard draft={entry.draft} />
		{:else}
			<!-- Web pages a search used or an answer cites, as links (OpenAI asks for clickable citations). -->
			{@const links = entry.call.kind === 'builtin' ? linkSources(entry.call.result) : []}
			<p class="activity {entry.call.status}" title={entry.call.name}>
				<span aria-hidden="true">{icon[entry.call.status]}</span>
				{#if entry.call.status === 'error'}
					{entry.call.label.replace(/…$/, '')}: {entry.call.error ?? 'failed'}
				{:else}
					{entry.call.label}{#if links.length > 0}:{/if}
				{/if}
				{#each links as source, i (source.url)}
					{#if i > 0}{SEPARATOR}{/if}
					<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- external web page -->
					<a href={source.url} target="_blank" rel="noopener noreferrer" title={source.url}>
						{source.label}
					</a>
				{/each}
			</p>
		{/if}
	{:else}
		<p class="empty">
			{#if !live}
				No transcript.
			{:else if muted}
				Microphone muted. Press Unmute to talk.
			{:else}
				Listening… say something.
			{/if}
		</p>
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
	.activity a {
		color: var(--accent);
	}
	.activity.error {
		color: var(--danger);
		border-left-color: var(--danger);
	}
	.empty {
		color: var(--fg-muted);
	}
</style>
