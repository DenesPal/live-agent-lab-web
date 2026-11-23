<script lang="ts">
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import MemoryEditor from '#lib/components/MemoryEditor.svelte';
	import ProjectNav from '#lib/components/ProjectNav.svelte';
	import * as Alert from '#lib/components/ui/alert/index.ts';
	import { MEMORY_TOKEN_BUDGET } from '#lib/memory.ts';
	import { live } from '#lib/state/live.svelte.ts';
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

<main class="mx-auto w-full max-w-184 px-4 pt-6 pb-16">
	<ProjectNav
		projectId={data.projectId}
		name={project?.name}
		current="memory"
		live={live.active && live.projectId === data.projectId}
	/>
	<h1 class="mt-4 mb-2 text-2xl font-semibold tracking-tight">Memory</h1>
	<p class="text-muted-foreground">
		The colleague starts every conversation in this project with both documents. It adds to project
		memory when you ask it to remember something, and updates it after each conversation.
	</p>

	{#if total > MEMORY_TOKEN_BUDGET}
		<Alert.Root variant="warning" class="mt-4">
			<TriangleAlertIcon aria-hidden="true" />
			<Alert.Description>
				Global and project memory together are about {total.toLocaleString()} tokens, over the
				{MEMORY_TOKEN_BUDGET.toLocaleString()}-token startup budget. Trim them so the conversation
				starts quickly and the model keeps the important parts.
			</Alert.Description>
		</Alert.Root>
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
