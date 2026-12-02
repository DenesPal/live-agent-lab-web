<script lang="ts">
	import { Input } from '#lib/components/ui/input/index.ts';
	import { createOtherChoice, OTHER } from '#lib/components/other-choice.svelte.ts';
	import * as NativeSelect from '#lib/components/ui/native-select/index.ts';
	import { modelOptions, type ModelKind } from '#lib/models.ts';

	let {
		id,
		label,
		value = $bindable(''),
		revision = 0,
		kind,
		ids,
		inherit,
		describedBy
	}: {
		id: string;
		/** The field's visible label, to name the "Other" id input. */
		label: string;
		value: string;
		/** Bump to close the "Other" field when the page replaces the value (Save, Clear all, another project). */
		revision?: number;
		kind: ModelKind;
		/** The models available to the key; empty while unknown, then this is a text field. */
		ids: readonly string[];
		/** For an override: the global value, offered as the empty "use the global" choice. */
		inherit?: string;
		describedBy?: string;
	} = $props();

	const other = createOtherChoice({
		value: () => value,
		setValue: (next) => (value = next),
		revision: () => revision
	});
	const options = $derived(modelOptions(ids, kind, value));
	const choose = (event: Event) => other.choose((event.currentTarget as HTMLSelectElement).value);
	const type = (event: Event) => other.type((event.currentTarget as HTMLInputElement).value);
</script>

{#if ids.length === 0}
	<Input {id} bind:value spellcheck="false" placeholder={inherit} aria-describedby={describedBy} />
{:else}
	<div class="flex flex-wrap gap-2">
		<NativeSelect.Root
			{id}
			class="w-auto flex-[1_1_14rem]"
			value={other.selected}
			onchange={choose}
			aria-describedby={describedBy}
		>
			{#if inherit !== undefined}
				<NativeSelect.Option value="">Global setting ({inherit || 'none'})</NativeSelect.Option>
			{:else if !value.trim() && !other.typing}
				<NativeSelect.Option value="" disabled>Choose a model</NativeSelect.Option>
			{/if}
			{#if options.current}
				<NativeSelect.Option value={options.current.id}>
					{options.current.listed
						? `${options.current.id} (may not be a ${kind} model)`
						: `${options.current.id} (not in your key's list)`}
				</NativeSelect.Option>
			{/if}
			{#if !options.models.length}
				<NativeSelect.Option value="(none)" disabled>
					No {kind} models in your key's list
				</NativeSelect.Option>
			{/if}
			{#each options.models as model (model)}
				<NativeSelect.Option value={model}>{model}</NativeSelect.Option>
			{/each}
			<NativeSelect.Option value={OTHER}>Other (type an id)…</NativeSelect.Option>
		</NativeSelect.Root>
		{#if other.typing}
			<Input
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
