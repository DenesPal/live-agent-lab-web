<script lang="ts">
	import { tick } from 'svelte';
	import { Input } from '#lib/components/ui/input/index.ts';
	import * as NativeSelect from '#lib/components/ui/native-select/index.ts';
	import { voiceOptions } from '#lib/voices.ts';

	let {
		id,
		label,
		value = $bindable(''),
		describedBy
	}: {
		id: string;
		/** The field's visible label, to name the "Other" id input. */
		label: string;
		/** The voice id; empty means the provider default (the voice is then left out of the session). */
		value: string;
		describedBy?: string;
	} = $props();

	const OTHER = '(other)';
	/** The user chose "Other…": type a voice id that isn't in the list. */
	let typing = $state(false);
	/** The value as this component last set it; any other change comes from outside. */
	let own = value;
	let custom = $state<HTMLInputElement | null>(null);
	const options = $derived(voiceOptions(value));
	const selected = $derived(typing ? OTHER : value.trim());

	// Reset, Clear all data or another project replaced the value: show it in the list again.
	$effect.pre(() => {
		if (value !== own) {
			own = value;
			typing = false;
		}
	});

	async function choose(event: Event) {
		const next = (event.currentTarget as HTMLSelectElement).value;
		typing = next === OTHER;
		if (typing) {
			await tick();
			custom?.focus();
		} else {
			own = value = next;
		}
	}

	function type(event: Event) {
		own = value = (event.currentTarget as HTMLInputElement).value;
	}
</script>

<div class="flex flex-wrap gap-2">
	<NativeSelect.Root
		{id}
		class="w-auto flex-[1_1_14rem]"
		value={selected}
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
	{#if typing}
		<Input
			bind:ref={custom}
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
