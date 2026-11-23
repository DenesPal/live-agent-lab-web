<script lang="ts">
	import type { TranscriptFragment } from '#lib/store/index.ts';
	import ChevronUpIcon from '@lucide/svelte/icons/chevron-up';

	/**
	 * The slim transcript (#107): the colleague's last message and, while the user is speaking,
	 * what they have said so far. A click opens the full transcript. Long text is clipped at the
	 * top, so the newest words stay in view.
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

	const lastAssistant = $derived(fragments.findLast((f) => f.speaker === 'assistant'));
	/** The user's words after the colleague's last message: what is being said now. */
	const caption = $derived.by(() => {
		const last = fragments.at(-1);
		return live && last?.speaker === 'user' ? last : undefined;
	});
</script>

<div
	class="bg-muted/50 relative mt-2 rounded-lg border px-3 py-2 pr-9 text-sm"
	role="group"
	aria-label="Latest speech"
>
	<div aria-live={live && !quiet ? 'polite' : 'off'} aria-atomic="false" class="grid gap-1">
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
		{#if !lastAssistant && !caption}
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
	<button
		type="button"
		class="focus-visible:ring-ring/50 absolute inset-0 rounded-lg outline-none focus-visible:ring-[3px]"
		aria-label="Open full transcript"
		title="Open full transcript"
		onclick={onopen}
	></button>
	<ChevronUpIcon
		class="text-muted-foreground pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2"
		aria-hidden="true"
	/>
</div>
