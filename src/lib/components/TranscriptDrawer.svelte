<script lang="ts">
	import XIcon from '@lucide/svelte/icons/x';
	import { Dialog } from 'bits-ui';
	import type { TranscriptFragment } from '#lib/store/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import Transcript from './Transcript.svelte';

	/** The full transcript for reading back (#107): a side drawer on wide screens, a sheet on phones. */
	let {
		open = $bindable(false),
		fragments,
		live = false,
		muted = false,
		startedAt,
		assistantLabel
	}: {
		open?: boolean;
		fragments: readonly TranscriptFragment[];
		live?: boolean;
		muted?: boolean;
		startedAt?: number;
		assistantLabel?: string;
	} = $props();
</script>

<Dialog.Root bind:open>
	<Dialog.Portal>
		<Dialog.Overlay class="fixed inset-0 z-40 bg-black/50" />
		<Dialog.Content
			aria-describedby={undefined}
			class={[
				'bg-background fixed z-50 flex flex-col shadow-lg outline-none',
				'inset-x-0 bottom-0 h-[85dvh] rounded-t-xl border-t',
				'min-[721px]:inset-y-0 min-[721px]:right-0 min-[721px]:left-auto min-[721px]:h-auto min-[721px]:w-110 min-[721px]:rounded-none min-[721px]:border-t-0 min-[721px]:border-l'
			]}
		>
			<header class="flex items-center justify-between gap-2 border-b px-4 py-2">
				<Dialog.Title class="text-base font-semibold">Transcript</Dialog.Title>
				<Dialog.Close>
					{#snippet child({ props })}
						<Button {...props} variant="ghost" size="icon-sm" aria-label="Close transcript">
							<XIcon aria-hidden="true" />
						</Button>
					{/snippet}
				</Dialog.Close>
			</header>
			<div class="flex min-h-0 flex-1 flex-col px-4">
				<Transcript {fragments} {live} {muted} {startedAt} {assistantLabel} startAtEnd />
			</div>
		</Dialog.Content>
	</Dialog.Portal>
</Dialog.Root>
