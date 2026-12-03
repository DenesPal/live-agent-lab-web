<script lang="ts">
	/**
	 * A per-project on/off override as one visible choice of three: "Default (On|Off)" inherits the
	 * global value, "On" and "Off" override it. Native radios, so the arrow keys move between them
	 * and the group is announced by its legend.
	 */
	let {
		id,
		legend,
		value = $bindable(''),
		inherit,
		describedBy
	}: {
		/** Prefix of the radios' ids; also the radio group name. */
		id: string;
		legend: string;
		/** '' inherits the global value. */
		value: '' | 'on' | 'off';
		/** The current global value, named in the "Default" choice. */
		inherit: boolean;
		describedBy?: string;
	} = $props();

	const choices = $derived([
		{ value: '', label: `Default (${inherit ? 'On' : 'Off'})` },
		{ value: 'on', label: 'On' },
		{ value: 'off', label: 'Off' }
	] as const);
</script>

<fieldset {id} class="grid gap-2" aria-describedby={describedBy}>
	<legend class="mb-2 text-sm leading-none font-medium">{legend}</legend>
	<div class="flex flex-wrap gap-x-6 gap-y-2">
		{#each choices as choice (choice.value)}
			<label class="flex items-center gap-2 text-sm">
				<input
					type="radio"
					name={id}
					value={choice.value}
					bind:group={value}
					class="accent-primary focus-visible:ring-ring/50 size-4 outline-none focus-visible:ring-[3px]"
				/>
				{choice.label}
			</label>
		{/each}
	</div>
</fieldset>
