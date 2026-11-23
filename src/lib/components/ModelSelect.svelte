<script lang="ts">
	import { tick } from 'svelte';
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
	let custom = $state<HTMLInputElement>();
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
	<input {id} bind:value spellcheck="false" placeholder={inherit} aria-describedby={describedBy} />
{:else}
	<div class="model-select">
		<select {id} value={selected} onchange={choose} aria-describedby={describedBy}>
			{#if inherit !== undefined}
				<option value="">Global setting ({inherit || 'none'})</option>
			{:else if !value.trim() && !typing}
				<option value="" disabled>Choose a model</option>
			{/if}
			{#if options.unlisted}
				<option value={options.unlisted}>{options.unlisted} (not in your key's list)</option>
			{/if}
			{#if options.suggested.length}
				<optgroup label={kind === 'voice' ? 'Voice models' : 'Text models'}>
					{#each options.suggested as model (model)}
						<option value={model}>{model}</option>
					{/each}
				</optgroup>
			{/if}
			{#if options.other.length}
				<optgroup label="Other models">
					{#each options.other as model (model)}
						<option value={model}>{model}</option>
					{/each}
				</optgroup>
			{/if}
			<option value={OTHER}>Other (type an id)…</option>
		</select>
		{#if typing}
			<input
				bind:this={custom}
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

<style>
	.model-select {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.model-select > * {
		flex: 1 1 14rem;
	}
</style>
