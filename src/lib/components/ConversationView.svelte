<script lang="ts">
	import type { IssueCard, IssueDraft, ToolCall, TranscriptFragment } from '#lib/store/index.ts';
	import TranscriptDrawer from './TranscriptDrawer.svelte';
	import TranscriptStrip from './TranscriptStrip.svelte';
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
		muted = false
	}: {
		fragments: readonly TranscriptFragment[];
		toolCalls?: readonly ToolCall[];
		drafts?: readonly IssueDraft[];
		issueCards?: readonly IssueCard[];
		live?: boolean;
		/** The mic is muted: the empty state shouldn't invite talking. */
		muted?: boolean;
	} = $props();

	let transcriptOpen = $state(false);
</script>

<WorkPanel {toolCalls} {drafts} {issueCards} {live} />
<TranscriptStrip
	{fragments}
	{live}
	{muted}
	quiet={transcriptOpen}
	onopen={() => (transcriptOpen = true)}
/>
<TranscriptDrawer bind:open={transcriptOpen} {fragments} {live} {muted} />
