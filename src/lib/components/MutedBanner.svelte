<script lang="ts">
	import MicOffIcon from '@lucide/svelte/icons/mic-off';
	import * as Alert from '#lib/components/ui/alert/index.ts';
</script>

<!-- An overlay, not a row: it floats over the page, so the transcript or a lecture slide below it
     doesn't move or resize when it appears. `pointer-events-none` lets clicks through to what is
     under it. z-5 sits over the page but under the sidebar drawer and its button (z-10) and
     dialogs (z-40, z-50), so it never hides their controls. -->
<div
	data-testid="muted-banner"
	class="pointer-events-none fixed top-3 left-1/2 z-5 w-max max-w-[calc(100vw-1.5rem)] -translate-x-1/2"
>
	<Alert.Root
		variant="warning"
		role={null}
		class="bg-warning/40 border-2 px-4 py-3 text-base shadow-lg backdrop-blur-sm has-[>svg]:grid-cols-[calc(var(--spacing)*5.5)_1fr] [&>svg]:size-5.5 [&>svg]:translate-y-0"
	>
		<MicOffIcon aria-hidden="true" />
		<Alert.Description class="text-base">
			<span>
				<strong>Microphone muted.</strong> The colleague can't hear you. Press Unmute to talk.
			</span>
		</Alert.Description>
	</Alert.Root>
</div>
