<script lang="ts">
	import { Input } from '#lib/components/ui/input/index.ts';
	import { createOtherChoice, OTHER } from '#lib/components/other-choice.svelte.ts';
	import * as NativeSelect from '#lib/components/ui/native-select/index.ts';
	import { voiceOptions } from '#lib/voices.ts';

	let {
		id,
		label,
		value = $bindable(''),
		revision = 0,
		describedBy
	}: {
		id: string;
		/** The field's visible label, to name the "Other" id input. */
		label: string;
		/** The voice id; empty means the provider default (the voice is then left out of the session). */
		value: string;
		/** Bump to close the "Other" field when the page replaces the value (Save, Clear all, another project). */
		revision?: number;
		describedBy?: string;
	} = $props();

	const other = createOtherChoice({
		value: () => value,
		setValue: (next) => (value = next),
		revision: () => revision
	});
	const options = $derived(voiceOptions(value));
	const choose = (event: Event) => other.choose((event.currentTarget as HTMLSelectElement).value);
	const type = (event: Event) => other.type((event.currentTarget as HTMLInputElement).value);
</script>

<div class="flex flex-wrap gap-2">
	<NativeSelect.Root
		{id}
		class="w-auto flex-[1_1_14rem]"
		value={other.selected}
		onchange={choose}
		aria-describedby={describedBy}
	>
		<NativeSelect.Option value="">Provider default</NativeSelect.Option>
		{#if options.current}
			<NativeSelect.Option value={options.current}>
				{options.current} (not in the list)
			</NativeSelect.Option>
		{/if}
		{#each options.voices as voice (voice)}
			<NativeSelect.Option value={voice}>{voice}</NativeSelect.Option>
		{/each}
		<NativeSelect.Option value={OTHER}>Other (type a voice)…</NativeSelect.Option>
	</NativeSelect.Root>
	{#if other.typing}
		<Input
			class="flex-[1_1_14rem]"
			{value}
			oninput={type}
			spellcheck="false"
			placeholder="Voice id"
			aria-label={`${label}: voice id`}
			aria-describedby={describedBy}
		/>
	{/if}
</div>
