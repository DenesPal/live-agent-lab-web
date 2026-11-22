<script lang="ts">
	import { resolve } from '$app/paths';
	import MemoryEditor from '#lib/components/MemoryEditor.svelte';
	import { MEMORY_TOKEN_BUDGET } from '#lib/memory.ts';
	import { memory } from '#lib/state/memory.svelte.ts';
	import { projects } from '#lib/state/projects.svelte.ts';
	import { GLOBAL_MEMORY } from '#lib/store/index.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const project = $derived(projects.get(data.projectId));
	const globalDoc = $derived(memory.get(GLOBAL_MEMORY));
	const projectDoc = $derived(memory.get(data.projectId));
	// From the drafts, so the warning follows unsaved edits.
	let projectTokens = $state(0);
	let globalTokens = $state(0);
	const total = $derived(projectTokens + globalTokens);

	$effect(() => {
		void memory.load(GLOBAL_MEMORY);
		void memory.load(data.projectId);
	});
</script>

<svelte:head>
	<title>Memory · {project?.name ?? 'Project'} · Planning colleague</title>
</svelte:head>

<main>
	<p class="back">
		<a href={resolve('/p/[projectId]', { projectId: data.projectId })}>← {project?.name}</a>
	</p>
	<h1>Memory</h1>
	<p class="intro">
		The colleague starts every conversation in this project with both documents. It adds to project
		memory when you ask it to remember something, and updates it after each conversation.
	</p>

	{#if total > MEMORY_TOKEN_BUDGET}
		<p class="warn" role="alert">
			Global and project memory together are about {total.toLocaleString()} tokens, over the
			{MEMORY_TOKEN_BUDGET.toLocaleString()}-token startup budget. Trim them so the conversation
			starts quickly and the model keeps the important parts.
		</p>
	{/if}

	{#key data.projectId}
		<MemoryEditor
			title="Project memory: {project?.name ?? ''}"
			hint="Facts, decisions and notes for this project only."
			doc={projectDoc}
			ready={memory.isLoaded(data.projectId)}
			bind:tokens={projectTokens}
			onsave={async (body: string) => {
				await memory.save(data.projectId, body);
			}}
		/>
	{/key}
	<MemoryEditor
		title="Global memory"
		hint="About you and how you work, shared by every project. Changed only when you ask."
		doc={globalDoc}
		ready={memory.isLoaded(GLOBAL_MEMORY)}
		bind:tokens={globalTokens}
		onsave={async (body: string) => {
			await memory.save(GLOBAL_MEMORY, body);
		}}
	/>
</main>

<style>
	main {
		max-width: 46rem;
		width: 100%;
		margin: 0 auto;
		padding: 1.5rem 1rem 4rem;
	}
	.back {
		margin: 0;
	}
	.intro {
		color: var(--fg-muted);
	}
	.warn {
		background: var(--warning-bg);
		color: var(--warning-fg);
		padding: 0.5rem 0.75rem;
		border-radius: var(--radius);
	}
</style>
