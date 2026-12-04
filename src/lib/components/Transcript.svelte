<script lang="ts">
	import { groupTurns } from '#lib/conversation/transcript.ts';
	import type { TranscriptFragment } from '#lib/store/index.ts';
	import ArrowDownIcon from '@lucide/svelte/icons/arrow-down';
	import { untrack } from 'svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import Stamp from './Stamp.svelte';

	/**
	 * What was said, in order: the read-back view (#107). Work (tool calls, cards, the reasoning
	 * model's answers) lives in the work panel.
	 */
	let {
		fragments,
		live = false,
		muted = false,
		startAtEnd = false,
		startedAt,
		assistantLabel = 'Colleague'
	}: {
		fragments: readonly TranscriptFragment[];
		live?: boolean;
		/** The mic is muted: the empty state shouldn't invite talking. */
		muted?: boolean;
		/** Open at the latest words, even when the conversation isn't live (read back from the end). */
		startAtEnd?: boolean;
		/** When the conversation started (epoch milliseconds): each turn shows when it began (#157). */
		startedAt?: number;
		/** What the assistant is called here (a lecturer, say); the user is always "You". */
		assistantLabel?: string;
	} = $props();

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

	let opened = false;

	// Follow the conversation while it's live, unless the reader has scrolled up to read back.
	$effect(() => {
		if (!container) return;
		// Any growth, including an earlier utterance still streaming.
		void fragments.reduce((n, f) => n + f.text.length, 0);
		void live;
		// Only content (or live) changes re-run this; scrolling back down must not.
		untrack(() => {
			if (!opened) {
				opened = true;
				if (startAtEnd) {
					toBottom();
					return;
				}
			}
			settle();
		});
	});

	// A taller or shorter view (window resize, panels above opening) moves the bottom edge.
	$effect(() => {
		if (!container || typeof ResizeObserver === 'undefined') return;
		const observer = new ResizeObserver(() => untrack(settle));
		observer.observe(container);
		return () => observer.disconnect();
	});

	/** An answer a tool call interrupted reads as one answer. */
	const turns = $derived(groupTurns(fragments));

	const label = (speaker: TranscriptFragment['speaker']) =>
		speaker === 'user' ? 'You' : assistantLabel;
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
		{#each turns as fragment (fragment.seq)}
			<p class={['mb-4 max-w-184', fragment.speaker]}>
				<span class="flex items-baseline gap-2">
					<span
						class={[
							'text-xs font-semibold tracking-wide uppercase',
							fragment.speaker === 'assistant' ? 'text-primary' : 'text-muted-foreground'
						]}
					>
						{label(fragment.speaker)}
					</span>
					<Stamp {startedAt} ms={fragment.startMs} />
				</span>
				<span class="text">{fragment.text}</span>
			</p>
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
