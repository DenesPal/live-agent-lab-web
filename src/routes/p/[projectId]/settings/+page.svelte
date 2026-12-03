<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import Trash2Icon from '@lucide/svelte/icons/trash-2';
	import LanguageSelect from '#lib/components/LanguageSelect.svelte';
	import ModelSelect from '#lib/components/ModelSelect.svelte';
	import ProjectNav from '#lib/components/ProjectNav.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Card from '#lib/components/ui/card/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import * as NativeSelect from '#lib/components/ui/native-select/index.ts';
	import { Textarea } from '#lib/components/ui/textarea/index.ts';
	import { DEFAULT_PROJECT_INSTRUCTIONS } from '#lib/prompts/default-instructions.ts';
	import { parseRepos } from '#lib/projects.ts';
	import { live } from '#lib/state/live.svelte.ts';
	import { models } from '#lib/state/models.svelte.ts';
	import { projects } from '#lib/state/projects.svelte.ts';
	import { settings } from '#lib/state/settings.svelte.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	interface Draft {
		name: string;
		repos: string;
		instructions: string;
		reasoningModel: string;
		conversationLanguage: string;
		/** '' uses the global setting. */
		webSearch: '' | 'on' | 'off';
		whiteboard: '' | 'on' | 'off';
	}

	const onOff = (v: boolean | undefined): Draft['webSearch'] =>
		v === undefined ? '' : v ? 'on' : 'off';

	function toDraft(): Draft {
		const p = projects.get(data.projectId);
		return {
			name: p?.name ?? '',
			repos: (p?.repos ?? []).join('\n'),
			instructions: p?.instructions ?? '',
			reasoningModel: p?.reasoningModel ?? '',
			conversationLanguage: p?.conversationLanguage ?? '',
			webSearch: onOff(p?.webSearch),
			whiteboard: onOff(p?.whiteboard)
		};
	}

	let draft = $state<Draft>(toDraft());
	/** Bumped when the form is replaced by saved values, so the dropdown closes "Other". */
	let revision = $state(0);
	const currentId = () => data.projectId;
	let loadedFor = $state(currentId());
	let status = $state('');

	// Navigating between projects reuses this component: reload the draft.
	$effect.pre(() => {
		if (data.projectId !== loadedFor) {
			loadedFor = data.projectId;
			draft = toDraft();
			revision++;
			status = '';
		}
	});

	// The override dropdown lists the models available to the saved key.
	$effect(() => {
		void models.load(settings.current);
	});

	const project = $derived(projects.get(data.projectId));
	const dirty = $derived(JSON.stringify(draft) !== JSON.stringify(toDraft()));
	const parsedRepos = $derived(parseRepos(draft.repos));

	async function save(event: SubmitEvent) {
		event.preventDefault();
		if (!project) return;
		const optional = (v: string) => (v.trim() ? v.trim() : undefined);
		await projects.save({
			...$state.snapshot(project),
			name: draft.name.trim() || 'Untitled project',
			repos: parsedRepos,
			instructions: draft.instructions.trim(),
			reasoningModel: optional(draft.reasoningModel),
			conversationLanguage: optional(draft.conversationLanguage),
			webSearch: draft.webSearch === '' ? undefined : draft.webSearch === 'on',
			whiteboard: draft.whiteboard === '' ? undefined : draft.whiteboard === 'on'
		});
		draft = toDraft();
		revision++;
		status = 'Saved.';
	}

	async function remove() {
		if (!project) return;
		if (live.active && live.projectId === project.id) {
			status = 'Stop the running conversation first.';
			return;
		}
		if (
			!confirm(
				`Delete the project "${project.name}" and all its conversations? This cannot be undone.`
			)
		) {
			return;
		}
		try {
			await projects.remove(project.id);
		} catch (e) {
			status = e instanceof Error ? e.message : String(e);
			return;
		}
		await goto(resolve('/'));
	}
</script>

<svelte:head>
	<title>{project?.name ?? 'Project'} settings · Planning colleague</title>
</svelte:head>

<main class="mx-auto w-full max-w-160 px-4 pt-6 pb-16">
	<ProjectNav
		projectId={data.projectId}
		name={project?.name}
		current="settings"
		live={live.active && live.projectId === data.projectId}
	/>
	<h1 class="mt-4 mb-6 text-2xl font-semibold tracking-tight">Project settings</h1>

	<form onsubmit={save} class="grid gap-6">
		<Card.Root>
			<Card.Content class="grid gap-5">
				<div class="grid gap-2">
					<Label for="project-name">Name</Label>
					<Input id="project-name" bind:value={draft.name} required />
				</div>
				<div class="grid gap-2">
					<Label for="project-repos">GitHub repositories</Label>
					<Textarea
						class="field-sizing-fixed"
						id="project-repos"
						bind:value={draft.repos}
						rows={3}
						spellcheck="false"
						placeholder="owner/name, one per line"
						aria-describedby="project-repos-help"
					/>
					<small id="project-repos-help" class="text-muted-foreground">
						{#if parsedRepos.length}
							Will save: {parsedRepos.join(', ')}.
						{/if}
						Used from milestone 3 (GitHub tools). Put only repos your token may write to.
					</small>
				</div>
				<div class="grid gap-2">
					<Label for="project-instructions">Project instructions</Label>
					<Textarea
						class="field-sizing-fixed"
						id="project-instructions"
						bind:value={draft.instructions}
						rows={8}
						placeholder="Who the assistant is in this project and what it should do."
						aria-describedby="project-instructions-help"
					/>
					<div class="flex flex-wrap items-center gap-x-4 gap-y-1">
						<small id="project-instructions-help" class="text-muted-foreground">
							Both the voice and the reasoning model get these. New projects start with a planning
							colleague; replace it to use the project for something else.
						</small>
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={draft.instructions.trim() === DEFAULT_PROJECT_INSTRUCTIONS}
							onclick={() => (draft.instructions = DEFAULT_PROJECT_INSTRUCTIONS)}
						>
							Reset to default
						</Button>
					</div>
				</div>
			</Card.Content>
		</Card.Root>

		<!-- A group named like the old fieldset legend: "Overrides (empty: use the global setting)". -->
		<Card.Root role="group" aria-labelledby="overrides-title" aria-describedby="overrides-help">
			<Card.Header>
				<Card.Title id="overrides-title" class="text-base"><h2>Overrides</h2></Card.Title>
				<Card.Description id="overrides-help">Empty: use the global setting.</Card.Description>
			</Card.Header>
			<Card.Content class="grid gap-5">
				<div class="grid gap-2">
					<Label for="reasoning-model">Reasoning (delegation) model</Label>
					<ModelSelect
						id="reasoning-model"
						label="Reasoning (delegation) model"
						kind="text"
						ids={models.ids}
						bind:value={draft.reasoningModel}
						{revision}
						inherit={settings.current.reasoningModel}
						describedBy="models-status"
					/>
					<small id="models-status" class="text-muted-foreground" aria-live="polite">
						{#if models.status === 'loading'}
							Loading the models available to your key…
						{:else if models.status === 'error'}
							Could not list the models ({models.error}). Type a model id, or leave it empty.
						{:else if models.status === 'idle'}
							Set your API key in <a href={resolve('/settings')}>Settings</a> to choose from a list.
						{/if}
					</small>
				</div>
				<div class="grid gap-2">
					<Label for="project-language">Conversation language</Label>
					<LanguageSelect
						id="project-language"
						bind:value={draft.conversationLanguage}
						inherit={settings.current.conversationLanguage}
					/>
				</div>
				<div class="grid gap-2">
					<Label for="web-search">Web search</Label>
					<NativeSelect.Root
						id="web-search"
						class="w-full"
						bind:value={draft.webSearch}
						aria-describedby="web-search-help"
					>
						<NativeSelect.Option value="">
							Global setting ({settings.current.webSearch ? 'on' : 'off'})
						</NativeSelect.Option>
						<NativeSelect.Option value="on">On</NativeSelect.Option>
						<NativeSelect.Option value="off">Off</NativeSelect.Option>
					</NativeSelect.Root>
					<small id="web-search-help" class="text-muted-foreground">
						Searching the web and reading pages; OpenAI bills each search.
					</small>
				</div>
				<div class="grid gap-2">
					<Label for="whiteboard">Whiteboard</Label>
					<NativeSelect.Root
						id="whiteboard"
						class="w-full"
						bind:value={draft.whiteboard}
						aria-describedby="whiteboard-help"
					>
						<NativeSelect.Option value="">
							Global setting ({settings.current.whiteboard ? 'on' : 'off'})
						</NativeSelect.Option>
						<NativeSelect.Option value="on">On</NativeSelect.Option>
						<NativeSelect.Option value="off">Off</NativeSelect.Option>
					</NativeSelect.Root>
					<small id="whiteboard-help" class="text-muted-foreground">
						Drawing diagrams and pictures on a whiteboard next to the conversation.
					</small>
				</div>
			</Card.Content>
		</Card.Root>

		<div class="flex items-center gap-4">
			<Button type="submit" disabled={!dirty}>Save</Button>
			{#if status}<span class="text-sm" role="status">{status}</span>{/if}
		</div>
	</form>

	<Card.Root class="border-destructive/40 mt-8">
		<Card.Header>
			<Card.Title class="text-base"><h2>Delete project</h2></Card.Title>
			<Card.Description>
				Deletes the project and all its conversations from this browser.
			</Card.Description>
		</Card.Header>
		<Card.Content>
			<Button variant="destructive" onclick={remove}>
				<Trash2Icon aria-hidden="true" />
				Delete project
			</Button>
		</Card.Content>
	</Card.Root>
</main>
