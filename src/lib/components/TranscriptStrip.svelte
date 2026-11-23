<script lang="ts">
	import { groupTurns } from '#lib/conversation/transcript.ts';
	import type { TranscriptFragment } from '#lib/store/index.ts';
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import ChevronUpIcon from '@lucide/svelte/icons/chevron-up';

	/**
	 * The slim transcript (#107): the colleague's last message and, while the user is speaking,
	 * what they have said so far. A click opens the full transcript. Long text is clipped at the
	 * top, so the newest words stay in view. On phones the previews can be hidden to give the work
	 * panel the room; the bar stays, with a way to open the full transcript.
	 */
	let {
		fragments,
		live = false,
		muted = false,
		quiet = false,
		onopen
	}: {
		fragments: readonly TranscriptFragment[];
		live?: boolean;
		muted?: boolean;
		/** The full transcript is open and announces the speech: don't say it twice. */
		quiet?: boolean;
		onopen: () => void;
	} = $props();

	/** A tool call splits an answer into two fragments: the strip shows the turn, not the piece. */
	const turns = $derived(groupTurns(fragments));
	const lastAssistant = $derived(turns.findLast((t) => t.speaker === 'assistant'));
	/**
	 * The user's words to show: while they are speaking (the newest fragment is theirs), or, when
	 * the colleague never answered, the last thing they said.
	 */
	const caption = $derived.by(() => {
		const last = turns.at(-1);
		if (live && last?.speaker === 'user') return last;
		return lastAssistant ? undefined : last;
	});

	/** Phones only: the previews are hidden (a class, so a wider window shows them again). */
	let collapsed = $state(false);
</script>

<div
	class="bg-muted/50 relative mt-2 rounded-lg border px-3 py-2 pr-11 text-sm"
	role="group"
	aria-label="Latest speech"
>
	<div
		aria-live={live && !quiet ? 'polite' : 'off'}
		aria-atomic="false"
		class={['grid gap-1', collapsed && 'max-[720px]:hidden']}
	>
		{#if lastAssistant}
			<div class="assistant flex gap-2">
				<span
					class="text-primary w-24 shrink-0 text-xs leading-5 font-semibold tracking-wide uppercase"
				>
					Colleague
				</span>
				<!-- column-reverse anchors the text to the bottom, so a long message is clipped at the top. -->
				<p
					class="text flex max-h-10 min-w-0 flex-col-reverse overflow-hidden leading-5 [overflow-wrap:anywhere] min-[721px]:max-h-15"
				>
					<span>{lastAssistant.text}</span>
				</p>
			</div>
		{/if}
		{#if caption}
			<div class="user flex gap-2">
				<span
					class="text-muted-foreground w-24 shrink-0 text-xs leading-5 font-semibold tracking-wide uppercase"
				>
					You
				</span>
				<p
					class="text text-muted-foreground flex max-h-10 min-w-0 flex-col-reverse overflow-hidden leading-5 [overflow-wrap:anywhere] min-[721px]:max-h-15"
				>
					<span>{caption.text}</span>
				</p>
			</div>
		{/if}
		{#if fragments.length === 0}
			<p class="empty text-muted-foreground leading-5">
				{#if !live}
					No transcript.
				{:else if muted}
					Microphone muted. Press Unmute to talk.
				{:else}
					Listening… say something.
				{/if}
			</p>
		{/if}
	</div>
	{#if collapsed}
		<p class="text-muted-foreground leading-5 min-[721px]:hidden">Transcript</p>
	{/if}
	<button
		type="button"
		class="focus-visible:ring-ring/50 absolute inset-0 rounded-lg outline-none focus-visible:ring-[3px]"
		aria-label="Open full transcript"
		title="Open full transcript"
		onclick={onopen}
	></button>
	<ChevronUpIcon
		class="text-muted-foreground pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 max-[720px]:hidden"
		aria-hidden="true"
	/>
	<!-- Phones: hides or shows the previews. Above the open button, so it gets its own taps. -->
	<button
		type="button"
		class="text-muted-foreground hover:bg-accent focus-visible:ring-ring/50 absolute top-1/2 right-1.5 z-10 flex size-8 -translate-y-1/2 items-center justify-center rounded-md outline-none focus-visible:ring-[3px] min-[721px]:hidden"
		aria-expanded={!collapsed}
		aria-label={collapsed ? 'Show latest speech' : 'Hide latest speech'}
		title={collapsed ? 'Show latest speech' : 'Hide latest speech'}
		onclick={() => (collapsed = !collapsed)}
	>
		{#if collapsed}<ChevronUpIcon class="size-4" aria-hidden="true" />{:else}<ChevronDownIcon
				class="size-4"
				aria-hidden="true"
			/>{/if}
	</button>
</div>
