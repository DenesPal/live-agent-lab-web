<script lang="ts">
	import { untrack } from 'svelte';
	import type { IssueCard, IssueDraft, ToolCall, TranscriptFragment } from '#lib/store/index.ts';
	import { lastDiagram } from '#lib/tools/whiteboard.ts';
	import TranscriptDrawer from './TranscriptDrawer.svelte';
	import TranscriptStrip from './TranscriptStrip.svelte';
	import Whiteboard from './Whiteboard.svelte';
	import WorkPanel from './WorkPanel.svelte';

	/**
	 * A conversation as two parts (#107): the work (cards, tool calls, the reasoning model's
	 * answers) fills the screen and new speech never moves it; the speech is a slim strip below it
	 * that opens the full transcript.
	 */
	let {
		fragments,
		toolCalls = [],
		drafts = [],
		issueCards = [],
		live = false,
		muted = false,
		startedAt,
		assistantLabel
	}: {
		fragments: readonly TranscriptFragment[];
		toolCalls?: readonly ToolCall[];
		drafts?: readonly IssueDraft[];
		issueCards?: readonly IssueCard[];
		live?: boolean;
		/** The mic is muted: the empty state shouldn't invite talking. */
		muted?: boolean;
		/** When the conversation started (epoch milliseconds): the base of the times shown (#157). */
		startedAt?: number;
		/** What the assistant is called in the transcript (default "Colleague"). */
		assistantLabel?: string;
	} = $props();

	let transcriptOpen = $state(false);

	// The whiteboard (#136): a second tab next to the work panel, hidden until the first drawing
	// is drawn. It opens by itself on the first one of a live conversation; later diagrams only
	// mark the tab, so someone who went back to the work isn't pulled away again.
	type Tab = 'work' | 'board';
	const diagram = $derived(lastDiagram(toolCalls));
	// Strings, not the object: `lastDiagram` builds a new object whenever `toolCalls` changes (on
	// every transcript word), and the board must not redraw for a drawing that is the same.
	const diagramSource = $derived(diagram?.source ?? '');
	const diagramKind = $derived(diagram?.kind ?? 'mermaid');
	let tab = $state<Tab>('work');
	let updated = $state(false);
	let announcement = $state('');
	let drawn = 0;
	/** The diagram seen at the last change; the one shown on mount counts as seen. */
	let seenDiagram = untrack(() => diagram?.callId);
	const shown = $derived(diagram ? tab : 'work');

	$effect(() => {
		const id = diagram?.callId;
		untrack(() => {
			if (id === seenDiagram) return;
			const first = seenDiagram === undefined;
			seenDiagram = id;
			if (id === undefined) {
				// A new conversation in the same view: start on the work again.
				tab = 'work';
				updated = false;
				announcement = '';
				return;
			}
			if (!live) {
				// Another conversation's diagram in the same view: nothing carries over.
				tab = 'work';
				updated = false;
				return;
			}
			// The number makes the text differ, so a screen reader says it every time.
			announcement = `The whiteboard has a new drawing (${++drawn}).`;
			if (first) tab = 'board';
			else if (tab !== 'board') updated = true;
		});
	});

	const tabs: { id: Tab; label: string }[] = [
		{ id: 'work', label: 'Work' },
		{ id: 'board', label: 'Whiteboard' }
	];

	function select(next: Tab) {
		tab = next;
		if (next === 'board') updated = false;
	}

	/** Arrow keys move between the tabs (WAI-ARIA tabs pattern); the focus follows. */
	function onKeydown(event: KeyboardEvent) {
		const keys: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, Home: -2, End: 2 };
		const step = keys[event.key];
		if (step === undefined) return;
		event.preventDefault();
		const at = tabs.findIndex((t) => t.id === shown);
		const to = Math.abs(step) === 2 ? (step < 0 ? 0 : tabs.length - 1) : (at + step + 2) % 2;
		select(tabs[to].id);
		document.getElementById(`tab-${tabs[to].id}`)?.focus();
	}
</script>

<!-- The work panel stays mounted under the tabs, so its scroll position and unseen count survive. -->
<div class="relative flex min-h-24 min-w-0 flex-1 flex-col gap-2">
	{#if diagram}
		<div role="tablist" aria-label="Conversation view" class="flex gap-1 border-b">
			{#each tabs as t (t.id)}
				<button
					type="button"
					role="tab"
					id="tab-{t.id}"
					aria-selected={shown === t.id}
					aria-controls="panel-{t.id}"
					tabindex={shown === t.id ? 0 : -1}
					class={[
						'focus-visible:ring-ring/50 -mb-px rounded-t-md border-b-2 px-3 py-1.5 text-sm font-medium outline-none focus-visible:ring-[3px]',
						shown === t.id
							? 'border-primary text-foreground'
							: 'text-muted-foreground hover:text-foreground border-transparent'
					]}
					onclick={() => select(t.id)}
					onkeydown={onKeydown}
				>
					{t.label}
					{#if t.id === 'board' && updated}
						<span class="bg-primary ml-1 inline-block size-1.5 rounded-full align-middle"></span>
						<span class="sr-only">(updated)</span>
					{/if}
				</button>
			{/each}
		</div>
	{/if}
	<!-- Both panels share one grid cell; the other one is hidden but keeps its place. -->
	<div class="grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)]">
		<div
			id="panel-work"
			role={diagram ? 'tabpanel' : undefined}
			aria-labelledby={diagram ? 'tab-work' : undefined}
			class={[
				'col-start-1 row-start-1 flex min-h-0 min-w-0 flex-col',
				shown !== 'work' && 'invisible'
			]}
			inert={shown !== 'work'}
		>
			<WorkPanel {toolCalls} {drafts} {issueCards} {live} {startedAt} />
		</div>
		{#if diagram}
			<div
				id="panel-board"
				role="tabpanel"
				aria-labelledby="tab-board"
				class={[
					'col-start-1 row-start-1 flex min-h-0 min-w-0 flex-col',
					shown !== 'board' && 'invisible'
				]}
				inert={shown !== 'board'}
			>
				<Whiteboard source={diagramSource} kind={diagramKind} />
			</div>
		{/if}
	</div>
	<p class="sr-only" role="status">{announcement}</p>
</div>
<TranscriptStrip
	{fragments}
	{live}
	{muted}
	quiet={transcriptOpen}
	{assistantLabel}
	onopen={() => (transcriptOpen = true)}
/>
<TranscriptDrawer
	bind:open={transcriptOpen}
	{fragments}
	{live}
	{muted}
	{startedAt}
	{assistantLabel}
/>
