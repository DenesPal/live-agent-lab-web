<script lang="ts">
	import { modelOptions, type ModelKind } from '#lib/models.ts';

	let {
		id,
		value = $bindable(''),
		kind,
		ids,
		inherit,
		describedBy
	}: {
		id: string;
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
	const options = $derived(modelOptions(ids, kind, value));
	const selected = $derived(typing ? OTHER : value.trim());

	function choose(event: Event) {
		const next = (event.currentTarget as HTMLSelectElement).value;
		typing = next === OTHER;
		if (!typing) value = next;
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
				bind:value
				spellcheck="false"
				placeholder={inherit ?? 'Model id'}
				aria-label="Model id"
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
