<script lang="ts">
	import type { IssueCard, IssueDraft, ToolCall, TranscriptFragment } from '#lib/store/index.ts';
	import ArrowDownIcon from '@lucide/svelte/icons/arrow-down';
	import { untrack } from 'svelte';
	import { linkSources } from '#lib/tools/web-search.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import DraftCard from './DraftCard.svelte';
	import GithubIssueCard from './GithubIssueCard.svelte';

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

	type Entry =
		| { kind: 'utterance'; key: string; at: number; fragment: TranscriptFragment }
		| { kind: 'tool'; key: string; at: number; call: ToolCall }
		| { kind: 'draft'; key: string; at: number; draft: IssueDraft }
		| { kind: 'issue'; key: string; at: number; card: IssueCard };

	const order: Record<Entry['kind'], number> = { utterance: 0, tool: 1, draft: 2, issue: 3 };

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
			...drafts.map((d): Entry => ({ kind: 'draft', key: `d${d.id}`, at: d.atMs, draft: d })),
			...issueCards.map((c): Entry => ({ kind: 'issue', key: `i${c.id}`, at: c.atMs, card: c }))
		].sort((a, b) => a.at - b.at || order[a.kind] - order[b.kind])
	);

	let container: HTMLElement | undefined = $state();
	/**
	 * The view follows the latest text: true until the reader scrolls up, and again once they're
	 * back at the bottom. The jump button shows while it's false.
	 */
	let atBottom = $state(true);
	/** How close to the bottom counts as back at the bottom when scrolling down. */
	const BOTTOM_SLACK_PX = 24;
	/** Position, content and view height at the last scroll event, to tell the reader from layout. */
	let lastTop = 0;
	let lastHeight = 0;
	let lastView = 0;

	const fromBottom = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight;

	function measure() {
		if (container) atBottom = fromBottom(container) <= BOTTOM_SLACK_PX;
	}

	function onScroll() {
		if (!container) return;
		const height = container.scrollHeight;
		const view = container.clientHeight;
		// Safari reports positions past either end while bouncing (overscroll); clamp them, or the
		// bounce back from below the bottom reads as the reader scrolling up.
		const top = Math.min(Math.max(container.scrollTop, 0), Math.max(0, height - view));
		const gap = fromBottom(container);
		// Any move up by the reader leaves the bottom, even a pixel, so the next words don't snap it
		// back. A taller view or shorter content also moves the position up (clamped to the new
		// bottom), but that's layout, not the reader: it falls through to the next check.
		if (top < lastTop && view === lastView && height >= lastHeight) atBottom = false;
		// Right at the bottom.
		else if (gap <= 1) atBottom = true;
		// Scrolling down (not sideways) to near the bottom follows again, but only with the content
		// height unchanged: when it changed, the browser moved the position (scroll anchoring after
		// text above grew or reflowed), not the reader. That keeps the view as it was, pinned or not.
		else if (top > lastTop && gap <= BOTTOM_SLACK_PX && height === lastHeight) atBottom = true;
		lastTop = top;
		lastHeight = height;
		lastView = view;
	}

	/** A wheel turn up unpins before its scroll event lands, so a delta can't snap it back. */
	function onWheel(e: WheelEvent) {
		if (e.deltaY < 0 && container && container.scrollTop > 0) atBottom = false;
	}

	/** The jump button disappears once clicked: keep keyboard focus in the transcript. */
	function jumpToLatest() {
		toBottom();
		container?.focus({ preventScroll: true });
	}

	function toBottom() {
		if (!container) return;
		container.scrollTop = container.scrollHeight;
		lastTop = container.scrollTop;
		lastHeight = container.scrollHeight;
		lastView = container.clientHeight;
		atBottom = true;
	}

	/**
	 * After the content or the view changed size. Live, a pinned view stays at the bottom and an
	 * unpinned one stays put: only the reader scrolling down (or the jump button) pins it again,
	 * so new text never pulls back a reader who scrolled up a little. Otherwise just re-check.
	 */
	function settle() {
		if (!live) measure();
		else if (atBottom) toBottom();
	}

	// Follow the conversation while it's live, unless the reader has scrolled up to read back.
	$effect(() => {
		if (!container) return;
		// Any growth, including an earlier utterance still streaming or a call finishing.
		void fragments.reduce((n, f) => n + f.text.length, 0);
		void toolCalls.map((c) => c.status).join();
		void drafts.map((d) => d.status).join();
		void issueCards.length;
		void live;
		// Only content (or live) changes re-run this; scrolling back down must not.
		untrack(settle);
	});

	// A taller or shorter view (window resize, panels above opening) moves the bottom edge.
	$effect(() => {
		if (!container || typeof ResizeObserver === 'undefined') return;
		const observer = new ResizeObserver(() => untrack(settle));
		observer.observe(container);
		return () => observer.disconnect();
	});

	const label = (speaker: TranscriptFragment['speaker']) =>
		speaker === 'user' ? 'You' : 'Colleague';
	/** Between source links; an expression, so the spaces survive whitespace trimming. */
	const SEPARATOR = ' · ';
	const icon: Record<ToolCall['status'], string> = { running: '⏳', done: '✓', error: '⚠' };
</script>

<div class="relative flex min-h-0 flex-1 flex-col">
	<!-- A scrolling region must be reachable with Tab so keyboard users can read back. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div
		role="region"
		aria-label="Transcript"
		class="focus-visible:ring-ring/50 flex-1 overflow-y-auto rounded-md py-4 outline-none focus-visible:ring-[3px]"
		bind:this={container}
		tabindex="0"
		onscroll={onScroll}
		onwheel={onWheel}
		aria-live={live ? 'polite' : 'off'}
	>
		{#each entries as entry (entry.key)}
			{#if entry.kind === 'utterance'}
				<p class={['mb-4 max-w-184', entry.fragment.speaker]}>
					<span
						class={[
							'block text-xs font-semibold tracking-wide uppercase',
							entry.fragment.speaker === 'assistant' ? 'text-primary' : 'text-muted-foreground'
						]}
					>
						{label(entry.fragment.speaker)}
					</span>
					<span class="text">{entry.fragment.text}</span>
				</p>
			{:else if entry.kind === 'draft'}
				<DraftCard draft={entry.draft} />
			{:else if entry.kind === 'issue'}
				<GithubIssueCard card={entry.card} />
			{:else}
				<!-- Web pages a search used or an answer cites, as links (OpenAI asks for clickable citations). -->
				{@const links = entry.call.kind === 'builtin' ? linkSources(entry.call.result) : []}
				<p
					class={[
						'activity mb-4 max-w-184 border-l-2 pl-2.5 text-sm',
						entry.call.status,
						entry.call.status === 'error'
							? 'border-destructive text-destructive'
							: 'text-muted-foreground'
					]}
					title={entry.call.name}
				>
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
			<p class="empty text-muted-foreground">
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
	{#if !atBottom}
		<Button
			variant="outline"
			size="icon"
			class="absolute right-3 bottom-3 rounded-full shadow-md"
			aria-label="Jump to latest"
			title="Jump to latest"
			onclick={jumpToLatest}
		>
			<ArrowDownIcon aria-hidden="true" />
		</Button>
	{/if}
</div>
