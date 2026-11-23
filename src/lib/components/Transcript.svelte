<script lang="ts">
	import type { IssueDraft, ToolCall, TranscriptFragment } from '#lib/store/index.ts';
	import ArrowDownIcon from '@lucide/svelte/icons/arrow-down';
	import { untrack } from 'svelte';
	import { linkSources } from '#lib/tools/web-search.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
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
	/**
	 * The view follows the latest text: true until the reader scrolls up, and again once they're
	 * back at the bottom. The jump button shows while it's false.
	 */
	let atBottom = $state(true);
	/** How close to the bottom counts as back at the bottom when scrolling down. */
	const BOTTOM_SLACK_PX = 24;
	/**
	 * How long after a wheel turn, key press or scrollbar drag a scroll event still counts as the
	 * reader's. Trackpad momentum keeps sending wheel events, so it stays covered.
	 */
	const INTENT_MS = 250;
	/** Touch scrolling coasts after the finger lifts, without any more input events. */
	const TOUCH_MOMENTUM_MS = 1000;
	/** Keys that scroll a focused region. */
	const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);
	const UP_KEYS = new Set(['ArrowUp', 'PageUp', 'Home']);
	/** Until when the reader's own input (not layout) can be moving the view. */
	let intentUntil = 0;
	let touching = false;
	let draggingScrollbar = false;
	/** Position, content and view height at the last scroll event, to tell the reader from layout. */
	let lastTop = 0;
	let lastHeight = 0;
	let lastView = 0;

	/** Sets the pin; in dev, says why when it flips, to trace a view that drifts off the bottom. */
	function pin(value: boolean, why: string) {
		if (import.meta.env.DEV && atBottom !== value && container) {
			const { scrollTop, scrollHeight, clientHeight } = container;
			console.debug(`[transcript] ${value ? 'follow' : 'unpinned'}: ${why}`, {
				scrollTop,
				scrollHeight,
				clientHeight,
				lastTop,
				lastHeight,
				lastView
			});
		}
		atBottom = value;
	}

	const fromBottom = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight;

	function measure() {
		if (container) pin(fromBottom(container) <= BOTTOM_SLACK_PX, 'measured at rest');
	}

	const now = () => performance.now();
	const readerIsActive = () => (touching && !touchTowardsTop) || now() < intentUntil;
	const noteIntent = (ms = INTENT_MS) => (intentUntil = Math.max(intentUntil, now() + ms));

	function onScroll() {
		if (!container) return;
		const height = container.scrollHeight;
		const view = container.clientHeight;
		// Safari reports positions past either end while bouncing (overscroll); clamp them, or the
		// bounce back from below the bottom reads as the reader scrolling up.
		const top = Math.min(Math.max(container.scrollTop, 0), Math.max(0, height - view));
		const gap = fromBottom(container);
		// Dragging the scrollbar sends no other input events: keep the intent alive while it scrolls
		// down, and end it on a move up.
		if (draggingScrollbar) {
			if (top < lastTop) intentUntil = 0;
			else noteIntent();
		}
		// Any move up by the reader leaves the bottom, even a pixel, so the next words don't snap it
		// back. A taller view or shorter content also moves the position up (clamped to the new
		// bottom), but that's layout, not the reader: it falls through to the next check.
		if (top < lastTop && view === lastView && height >= lastHeight)
			pin(false, `scroll up ${lastTop - top}px, reader input ${readerIsActive()}`);
		// Right at the bottom.
		else if (gap <= 1) pin(true, 'at the bottom');
		// Scrolling down (not sideways) to near the bottom follows again when the reader did it, even
		// if text arrived since the last scroll event: they came back to the end.
		else if (top > lastTop && gap <= BOTTOM_SLACK_PX && readerIsActive())
			pin(true, 'reader scrolled down near the bottom');
		// Without input from the reader, only an unchanged content height proves they scrolled: when
		// it changed, the browser moved the position (scroll anchoring after text above grew or
		// reflowed). That keeps the view as it was, pinned or not.
		else if (top > lastTop && gap <= BOTTOM_SLACK_PX && height === lastHeight)
			pin(true, 'scrolled down near the bottom, height unchanged');
		lastTop = top;
		lastHeight = height;
		lastView = view;
	}

	/** A wheel turn up unpins before its scroll event lands, so a delta can't snap it back. */
	function onWheel(e: WheelEvent) {
		// Only a turn down is input towards the bottom; one up ends any resume window.
		if (e.deltaY > 0) noteIntent();
		else if (e.deltaY < 0) intentUntil = 0;
		if (e.deltaY < 0 && container && container.scrollTop > 0) pin(false, `wheel up ${e.deltaY}`);
	}

	function onKeydown(e: KeyboardEvent) {
		if (e.altKey || e.ctrlKey || e.metaKey || !SCROLL_KEYS.has(e.key)) return;
		const target = e.target as HTMLElement;
		// Typing in a draft card's field moves its caret; Space on a button or link activates it.
		if (target.closest('input, textarea, select, [contenteditable]')) return;
		if (e.key === ' ' && target !== container) return;
		// Keys towards the top end a resume window instead of opening one.
		if (UP_KEYS.has(e.key) || (e.key === ' ' && e.shiftKey)) intentUntil = 0;
		else noteIntent();
	}

	/** The finger moves down: the content scrolls up, away from the bottom. */
	let touchTowardsTop = false;
	let touchY = 0;
	/** The finger whose movement sets the direction: the first one down. */
	let touchId: number | undefined;
	/** Nodes a touch began on, which get their own touchend (see onTouchStart). */
	let touchNodes: Node[] = [];

	function onTouchStart(e: TouchEvent) {
		// Only the first finger starts a gesture: a second one joining keeps its direction.
		if (!touching || e.touches.length <= 1) {
			touchTowardsTop = false;
			touchId = e.touches[0]?.identifier;
			touchY = e.touches[0]?.clientY ?? 0;
		}
		touching = true;
		// A touch ends on the node it started on: when that node leaves the page mid-gesture, the
		// end never bubbles to the window, so listen on the node itself too (the same function, so
		// a second finger on the node adds no second listener).
		const node = e.target;
		if (node instanceof Node && node !== container && !touchNodes.includes(node)) {
			touchNodes.push(node);
			node.addEventListener('touchend', onNodeTouchEnd);
			node.addEventListener('touchcancel', onNodeTouchEnd);
		}
	}

	function onTouchMove(e: TouchEvent) {
		const touches = [...e.touches];
		let finger = touches.find((t) => t.identifier === touchId);
		// The tracked finger lifted: carry on with another from where it is, keeping the direction.
		if (!finger) {
			finger = touches[0];
			touchId = finger?.identifier;
			touchY = finger?.clientY ?? touchY;
			return;
		}
		if (finger.clientY === touchY) return;
		touchTowardsTop = finger.clientY > touchY;
		touchY = finger.clientY;
		if (touchTowardsTop) intentUntil = 0;
	}

	function forgetTouchNode(node: Node) {
		node.removeEventListener('touchend', onNodeTouchEnd);
		node.removeEventListener('touchcancel', onNodeTouchEnd);
		touchNodes = touchNodes.filter((n) => n !== node);
	}

	function onNodeTouchEnd(event: Event) {
		const e = event as TouchEvent;
		// Keep listening until the last finger on this node is up.
		if (e.targetTouches.length === 0 && e.currentTarget instanceof Node)
			forgetTouchNode(e.currentTarget);
		onTouchEnd(e);
	}

	/**
	 * Listened for on the window and on the touched node. With two fingers, one lifting isn't the end.
	 * Touch momentum only counts towards the bottom: after a flick up it can't re-pin.
	 */
	function onTouchEnd(e: TouchEvent) {
		const rest = [...e.touches];
		if (rest.length > 0) {
			// The tracked finger lifted: hand over to a finger still down, keeping the direction.
			if (!rest.some((t) => t.identifier === touchId)) {
				touchId = rest[0].identifier;
				touchY = rest[0].clientY;
			}
			return;
		}
		if (touching && !touchTowardsTop) noteIntent(TOUCH_MOMENTUM_MS);
		touching = false;
	}

	/** A press on the region itself, not on its text or cards, is on its scrollbar. */
	function onPointerDown(e: PointerEvent) {
		if (e.target !== container || e.pointerType === 'touch') return;
		draggingScrollbar = true;
		noteIntent();
	}

	function onPointerUp() {
		draggingScrollbar = false;
	}

	/** Some browsers send no pointerup after a scrollbar drag: a move with no button down ends it. */
	function onPointerMove(e: PointerEvent) {
		if (draggingScrollbar && e.buttons === 0) onPointerUp();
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
		pin(true, 'jumped or followed to the bottom');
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
		void live;
		// Only content (or live) changes re-run this; scrolling back down must not.
		untrack(settle);
	});

	// Touched nodes keep a listener until their last finger lifts: drop them with the component.
	$effect(() => () => touchNodes.slice().forEach(forgetTouchNode));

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

<svelte:window
	onpointerup={onPointerUp}
	onpointercancel={onPointerUp}
	onpointermove={onPointerMove}
	onblur={onPointerUp}
	ontouchend={onTouchEnd}
	ontouchcancel={onTouchEnd}
/>

<div class="relative flex min-h-0 flex-1 flex-col">
	<!-- A scrolling region must be reachable with Tab so keyboard users can read back. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
	<div
		role="region"
		aria-label="Transcript"
		class="focus-visible:ring-ring/50 flex-1 overflow-y-auto rounded-md py-4 outline-none focus-visible:ring-[3px]"
		bind:this={container}
		tabindex="0"
		onscroll={onScroll}
		onwheel={onWheel}
		onkeydown={onKeydown}
		ontouchstart={onTouchStart}
		ontouchmove={onTouchMove}
		onpointerdown={onPointerDown}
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
			size="icon"
			class="absolute right-7.5 bottom-3 rounded-full shadow-md"
			aria-label="Jump to latest"
			title="Jump to latest"
			onclick={jumpToLatest}
		>
			<ArrowDownIcon aria-hidden="true" />
		</Button>
	{/if}
</div>
