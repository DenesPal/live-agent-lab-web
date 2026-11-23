<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import ModelSelect from '#lib/components/ModelSelect.svelte';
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
			webSearch: onOff(p?.webSearch)
		};
	}

	let draft = $state<Draft>(toDraft());
	const currentId = () => data.projectId;
	let loadedFor = $state(currentId());
	let status = $state('');

	// Navigating between projects reuses this component: reload the draft.
	$effect.pre(() => {
		if (data.projectId !== loadedFor) {
			loadedFor = data.projectId;
			draft = toDraft();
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
			webSearch: draft.webSearch === '' ? undefined : draft.webSearch === 'on'
		});
		draft = toDraft();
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

<main>
	<p class="back">
		<a href={resolve('/p/[projectId]', { projectId: data.projectId })}>← {project?.name}</a>
	</p>
	<h1>Project settings</h1>

	<form onsubmit={save}>
		<label>
			<span>Name</span>
			<input bind:value={draft.name} required />
		</label>
		<label>
			<span>GitHub repositories</span>
			<textarea
				bind:value={draft.repos}
				rows="3"
				spellcheck="false"
				placeholder="owner/name, one per line"></textarea>
			<small>
				{#if parsedRepos.length}
					Will save: {parsedRepos.join(', ')}.
				{/if}
				Used from milestone 3 (GitHub tools). Put only repos your token may write to.
			</small>
		</label>
		<label>
			<span>Project instructions</span>
			<textarea
				bind:value={draft.instructions}
				rows="5"
				placeholder="What this project is, who it's for, conventions the colleague should follow."
			></textarea>
		</label>
		<fieldset>
			<legend>Overrides (empty: use the global setting)</legend>
			<div class="field">
				<label for="reasoning-model">Reasoning (delegation) model</label>
				<ModelSelect
					id="reasoning-model"
					label="Reasoning (delegation) model"
					kind="text"
					ids={models.ids}
					bind:value={draft.reasoningModel}
					inherit={settings.current.reasoningModel}
					describedBy="models-status"
				/>
				<small id="models-status" aria-live="polite">
					{#if models.status === 'loading'}
						Loading the models available to your key…
					{:else if models.status === 'error'}
						Could not list the models ({models.error}). Type a model id, or leave it empty.
					{:else if models.status === 'idle'}
						Set your API key in <a href={resolve('/settings')}>Settings</a> to choose from a list.
					{/if}
				</small>
			</div>
			<label>
				<span>Conversation language</span>
				<input
					bind:value={draft.conversationLanguage}
					placeholder={settings.current.conversationLanguage || 'The model decides'}
				/>
			</label>
			<div class="field">
				<label for="web-search">Web search</label>
				<select id="web-search" bind:value={draft.webSearch} aria-describedby="web-search-help">
					<option value="">Global setting ({settings.current.webSearch ? 'on' : 'off'})</option>
					<option value="on">On</option>
					<option value="off">Off</option>
				</select>
				<small id="web-search-help">
					Searching the web and reading pages; OpenAI bills each search.
				</small>
			</div>
		</fieldset>

		<div class="actions">
			<button type="submit" class="primary" disabled={!dirty}>Save</button>
			{#if status}<span role="status">{status}</span>{/if}
		</div>
	</form>

	<section class="danger-zone">
		<h2>Delete project</h2>
		<p>Deletes the project and all its conversations from this browser.</p>
		<button type="button" class="danger" onclick={remove}>Delete project</button>
	</section>
</main>

<style>
	main {
		max-width: 40rem;
		width: 100%;
		margin: 0 auto;
		padding: 1.5rem 1rem 4rem;
	}
	.back {
		margin: 0;
	}
	label {
		display: block;
		margin-block: 0.9rem;
	}
	.field {
		margin-block: 0.9rem;
	}
	.field > label {
		display: block;
		font-weight: 600;
		margin: 0 0 0.25rem;
	}
	label > span:first-child {
		display: block;
		font-weight: 600;
		margin-bottom: 0.25rem;
	}
	small {
		display: block;
		color: var(--fg-muted);
		margin-top: 0.25rem;
	}
	fieldset {
		border: 1px solid var(--border);
		border-radius: var(--radius);
		padding: 0 1rem;
	}
	legend {
		color: var(--fg-muted);
		font-size: 0.9rem;
		padding: 0 0.25rem;
	}
	.actions {
		display: flex;
		align-items: center;
		gap: 1rem;
		margin-top: 1rem;
	}
	.danger-zone {
		border-top: 1px solid var(--border);
		margin-top: 2rem;
		padding-top: 1rem;
	}
	h2 {
		font-size: 1.05rem;
	}
</style>
