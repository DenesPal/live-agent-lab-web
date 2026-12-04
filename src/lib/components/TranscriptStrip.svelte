<script lang="ts">
	import { groupTurns } from '#lib/conversation/transcript.ts';
	import type { TranscriptFragment } from '#lib/store/index.ts';
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import ChevronUpIcon from '@lucide/svelte/icons/chevron-up';

	/**
	 * The slim transcript (#107): one caption area, exactly two lines high whatever is in it
	 * (#167), so the work above it never resizes. Like subtitles it shows whoever speaks now: the
	 * user's words while they speak, otherwise the assistant's last message. A click opens the
	 * full transcript. Long text is clipped at the top, so the newest words stay in view. On
	 * phones the caption can be hidden to give the work panel the room; the bar stays, with a way
	 * to open the full transcript.
	 */
	let {
		fragments,
		live = false,
		muted = false,
		quiet = false,
		assistantLabel = 'Colleague',
		onopen
	}: {
		fragments: readonly TranscriptFragment[];
		live?: boolean;
		muted?: boolean;
		/** The full transcript is open and announces the speech: don't say it twice. */
		quiet?: boolean;
		/** What the assistant is called here (a lecturer, say); the user is always "You". */
		assistantLabel?: string;
		onopen: () => void;
	} = $props();

	/** A tool call splits an answer into two fragments: the strip shows the turn, not the piece. */
	const turns = $derived(groupTurns(fragments));
	const lastAssistant = $derived(turns.findLast((t) => t.speaker === 'assistant'));
	/**
	 * The one turn to show: the user's while they are speaking (the newest turn is theirs),
	 * otherwise the assistant's last message, or, when the assistant never answered, the last
	 * thing the user said.
	 */
	const caption = $derived.by(() => {
		const last = turns.at(-1);
		if (live && last?.speaker === 'user' && last.text.trim()) return last;
		return lastAssistant ?? last;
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
		class={['h-10 overflow-hidden', collapsed && 'max-[720px]:hidden']}
	>
		{#if caption}
			<div class={['caption flex items-end gap-2', caption.speaker]}>
				<span
					class={[
						'w-24 shrink-0 text-xs leading-5 font-semibold tracking-wide uppercase',
						caption.speaker === 'assistant' ? 'text-primary' : 'text-muted-foreground'
					]}
				>
					{caption.speaker === 'assistant' ? assistantLabel : 'You'}
				</span>
				<!-- column-reverse anchors the text to the bottom, so a long message is clipped at the top. -->
				<p
					class={[
						'text flex h-10 min-w-0 flex-col-reverse overflow-hidden leading-5 [overflow-wrap:anywhere]',
						caption.speaker === 'user' && 'text-muted-foreground'
					]}
				>
					<span>{caption.text}</span>
				</p>
			</div>
		{:else}
			<p class="empty text-muted-foreground flex h-10 items-end leading-5">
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
