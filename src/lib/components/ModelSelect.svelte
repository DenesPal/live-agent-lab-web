<script lang="ts">
	import { tick } from 'svelte';
	import { Input } from '#lib/components/ui/input/index.ts';
	import * as NativeSelect from '#lib/components/ui/native-select/index.ts';
	import { modelOptions, type ModelKind } from '#lib/models.ts';

	let {
		id,
		label,
		value = $bindable(''),
		kind,
		ids,
		inherit,
		describedBy
	}: {
		id: string;
		/** The field's visible label, to name the "Other" id input. */
		label: string;
		value: string;
		kind: ModelKind;
		/** The models available to the key; empty while unknown, then this is a text field. */
		ids: readonly string[];
		/** For an override: the global value, offered as the empty "use the global" choice. */
		inherit?: string;
		describedBy?: string;
	} = $props();

	const OTHER = '(other)';
	/** The user chose "Other…": type an id that isn't in the list. */
	let typing = $state(false);
	/** The value as this component last set it; any other change comes from outside. */
	let own = value;
	let custom = $state<HTMLInputElement | null>(null);
	const options = $derived(modelOptions(ids, kind, value));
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

{#if ids.length === 0}
	<Input {id} bind:value spellcheck="false" placeholder={inherit} aria-describedby={describedBy} />
{:else}
	<div class="flex flex-wrap gap-2">
		<NativeSelect.Root
			{id}
			class="w-auto flex-[1_1_14rem]"
			value={selected}
			onchange={choose}
			aria-describedby={describedBy}
		>
			{#if inherit !== undefined}
				<NativeSelect.Option value="">Global setting ({inherit || 'none'})</NativeSelect.Option>
			{:else if !value.trim() && !typing}
				<NativeSelect.Option value="" disabled>Choose a model</NativeSelect.Option>
			{/if}
			{#if options.unlisted}
				<NativeSelect.Option value={options.unlisted}>
					{options.unlisted} (not in your key's list)
				</NativeSelect.Option>
			{/if}
			{#if options.suggested.length}
				<NativeSelect.OptGroup label={kind === 'voice' ? 'Voice models' : 'Text models'}>
					{#each options.suggested as model (model)}
						<NativeSelect.Option value={model}>{model}</NativeSelect.Option>
					{/each}
				</NativeSelect.OptGroup>
			{/if}
			{#if options.other.length}
				<NativeSelect.OptGroup label="Other models">
					{#each options.other as model (model)}
						<NativeSelect.Option value={model}>{model}</NativeSelect.Option>
					{/each}
				</NativeSelect.OptGroup>
			{/if}
			<NativeSelect.Option value={OTHER}>Other (type an id)…</NativeSelect.Option>
		</NativeSelect.Root>
		{#if typing}
			<Input
				bind:ref={custom}
				class="flex-[1_1_14rem]"
				{value}
				oninput={type}
				spellcheck="false"
				placeholder={inherit ?? 'Model id'}
				aria-label={`${label}: model id`}
				aria-describedby={describedBy}
			/>
		{/if}
	</div>
{/if}
