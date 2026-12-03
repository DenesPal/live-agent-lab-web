<script lang="ts">
	import * as NativeSelect from '#lib/components/ui/native-select/index.ts';
	import { languageChoices } from '#lib/languages.ts';

	let {
		id,
		value = $bindable(''),
		inherit
	}: {
		id: string;
		value: string;
		/**
		 * For an override: the global language, offered as the empty "use the global" choice.
		 * Left out, a language is required and there is no empty choice.
		 */
		inherit?: string;
	} = $props();

	const choices = $derived(languageChoices(value));
</script>

<NativeSelect.Root {id} class="w-full" bind:value>
	{#if inherit !== undefined}
		<NativeSelect.Option value="">Global Default ({inherit})</NativeSelect.Option>
	{/if}
	{#each choices as language (language)}
		<NativeSelect.Option value={language}>{language}</NativeSelect.Option>
	{/each}
</NativeSelect.Root>
