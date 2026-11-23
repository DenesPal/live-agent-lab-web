<script lang="ts">
	import { resolve } from '$app/paths';
	import ModelSelect from '#lib/components/ModelSelect.svelte';
	import { apiBaseProblem, normalizeSettings } from '#lib/settings.ts';
	import { conversations } from '#lib/state/conversations.svelte.ts';
	import { live } from '#lib/state/live.svelte.ts';
	import { models } from '#lib/state/models.svelte.ts';
	import { projects } from '#lib/state/projects.svelte.ts';
	import { errorText, settings } from '#lib/state/settings.svelte.ts';
	import type { Settings } from '#lib/store/index.ts';

	const snapshot = (): Settings => ({ ...settings.current });
	let draft = $state<Settings>(snapshot());
	let showKey = $state(false);
	let showToken = $state(false);
	let status = $state<{ kind: 'info' | 'error'; text: string }>({ kind: 'info', text: '' });

	const dirty = $derived(JSON.stringify(draft) !== JSON.stringify(settings.current));

	// The dropdowns list the models of the saved key; "Load models" tries the typed key at the
	// saved API base, and is off while the base is edited: the key must not go to an address
	// other than the one shown, nor to one that isn't saved yet.
	$effect(() => {
		void models.load(settings.current);
	});
	const base = (url: string) => url.trim().replace(/\/+$/, '');
	const keyChanged = $derived(draft.openaiKey.trim() !== settings.current.openaiKey.trim());
	const baseChanged = $derived(base(draft.apiBase) !== base(settings.current.apiBase));

	// A "Saved." message must not linger over new, unsaved edits.
	$effect(() => {
		if (dirty && status.kind === 'info' && status.text) status = { kind: 'info', text: '' };
	});

	async function save(event: SubmitEvent) {
		event.preventDefault();
		const next = normalizeSettings($state.snapshot(draft));
		const problem = apiBaseProblem(next.apiBase);
		if (problem) {
			status = { kind: 'error', text: problem };
			return;
		}
		try {
			await settings.save(next);
			draft = snapshot();
			status = { kind: 'info', text: 'Saved.' };
			// A key added now can summarise conversations a reload cut off.
			void live.summariseRepaired(settings.current);
		} catch (e) {
			status = { kind: 'error', text: `Could not save: ${errorText(e)}` };
		}
	}

	async function clearAll() {
		if (live.active) {
			status = { kind: 'error', text: 'Stop the running conversation first.' };
			return;
		}
		if (
			!confirm(
				'Delete all settings, keys and conversations stored in this browser? This cannot be undone.'
			)
		) {
			return;
		}
		try {
			live.cancelSummary();
			await settings.clearAll();
			models.forget();
			// Drop the typed key at once, before anything else can await.
			draft = snapshot();
			live.reset();
			await Promise.all([projects.refresh(), conversations.refresh()]);
			status = { kind: 'info', text: 'All data cleared.' };
		} catch (e) {
			status = { kind: 'error', text: `Could not clear: ${errorText(e)}` };
		}
	}
</script>

<svelte:head>
	<title>Settings · Planning colleague</title>
</svelte:head>

{#snippet secretField(
	id: string,
	label: string,
	placeholder: string,
	shown: boolean,
	toggle: () => void,
	describedBy: string
)}
	<div class="field">
		<label for={id}>{label}</label>
		<div class="secret">
			{#if id === 'openai-key'}
				<input
					{id}
					type={shown ? 'text' : 'password'}
					bind:value={draft.openaiKey}
					autocomplete="new-password"
					data-1p-ignore
					data-lpignore="true"
					spellcheck="false"
					{placeholder}
					aria-describedby={describedBy}
				/>
			{:else}
				<input
					{id}
					type={shown ? 'text' : 'password'}
					bind:value={draft.githubToken}
					autocomplete="new-password"
					data-1p-ignore
					data-lpignore="true"
					spellcheck="false"
					{placeholder}
					aria-describedby={describedBy}
				/>
			{/if}
			<button type="button" aria-controls={id} aria-pressed={shown} onclick={toggle}>
				{shown ? 'Hide' : 'Show'}<span class="visually-hidden"> {label}</span>
			</button>
		</div>
	</div>
{/snippet}

<main>
	<p class="back"><a href={resolve('/')}>← Back</a></p>
	<h1>Settings</h1>

	<form onsubmit={save}>
		<section>
			<h2>OpenAI</h2>
			{@render secretField(
				'openai-key',
				'OpenAI API key',
				'sk-…',
				showKey,
				() => (showKey = !showKey),
				'openai-key-warning'
			)}
			<p class="warning" id="openai-key-warning">
				The key is stored in this browser. Use a separate OpenAI project with a spend cap, and never
				share the key.
			</p>
			<div class="field">
				<label for="voice-model">Voice model</label>
				<ModelSelect
					id="voice-model"
					label="Voice model"
					kind="voice"
					ids={models.ids}
					bind:value={draft.voiceModel}
					describedBy="models-status"
				/>
			</div>
			<div class="field">
				<label for="reasoning-model">Reasoning (delegation) model</label>
				<ModelSelect
					id="reasoning-model"
					label="Reasoning (delegation) model"
					kind="text"
					ids={models.ids}
					bind:value={draft.reasoningModel}
					describedBy="models-status"
				/>
			</div>
			<div class="field">
				<label for="summary-model">Text model for summaries</label>
				<ModelSelect
					id="summary-model"
					label="Text model for summaries"
					kind="text"
					ids={models.ids}
					bind:value={draft.summaryModel}
					describedBy="models-status"
				/>
			</div>
			<div class="models-status">
				<small id="models-status" aria-live="polite">
					{#if models.status === 'loading'}
						Loading the models available to your key…
					{:else if models.status === 'ready'}
						{models.ids.length} models available to your key.
					{:else if models.status === 'error'}
						Could not list the models ({models.error}). Type the model ids instead.
					{:else}
						Enter your API key to choose from the models available to it.
					{/if}
					{#if baseChanged}
						Save to list models from the new API base URL.
					{/if}
				</small>
				<button
					type="button"
					disabled={!draft.openaiKey.trim() || baseChanged}
					onclick={() =>
						models.load({ openaiKey: draft.openaiKey, apiBase: settings.current.apiBase }, true)}
				>
					{keyChanged ? 'Load models for this key' : 'Refresh models'}
				</button>
			</div>
			<div class="field">
				<label for="voice">Voice</label>
				<input
					id="voice"
					bind:value={draft.voice}
					spellcheck="false"
					placeholder="Provider default"
				/>
			</div>
			<div class="field">
				<label for="api-base">API base URL</label>
				<input
					id="api-base"
					bind:value={draft.apiBase}
					spellcheck="false"
					aria-describedby="api-base-help"
				/>
				<small id="api-base-help">
					Leave as https://api.openai.com unless you run a session endpoint.
				</small>
			</div>
			<div class="field">
				<label class="check">
					<input
						type="checkbox"
						bind:checked={draft.webSearch}
						aria-describedby="web-search-help"
					/>
					Web search
				</label>
				<small id="web-search-help">
					Lets the colleague search the web and read pages (OpenAI's built-in tool). OpenAI bills
					each search on top of tokens. Turn it off if your reasoning model or OpenAI project
					doesn't support web search; otherwise conversations fail to start. Projects can override
					this.
				</small>
			</div>
		</section>

		<section>
			<h2>Conversation</h2>
			<div class="field">
				<label for="ui-language">Interface language</label>
				<select id="ui-language" bind:value={draft.uiLanguage}>
					<option value="en">English</option>
				</select>
			</div>
			<div class="field">
				<label for="conversation-language">Conversation language</label>
				<input
					id="conversation-language"
					bind:value={draft.conversationLanguage}
					placeholder="Empty: the model decides (for example Hungarian)"
				/>
			</div>
			<div class="field">
				<label for="global-instructions">Global instructions</label>
				<textarea
					id="global-instructions"
					bind:value={draft.globalInstructions}
					rows="5"
					placeholder="Anything the colleague should always know or do."></textarea>
			</div>
		</section>

		<section>
			<h2>GitHub</h2>
			{@render secretField(
				'github-token',
				'GitHub token',
				'github_pat_…',
				showToken,
				() => (showToken = !showToken),
				'github-token-help'
			)}
			<small id="github-token-help">
				Lets the colleague read and create issues and read files in the repositories you list in a
				project's settings. Create a <strong>fine-grained</strong> personal access token for the
				<strong>selected repositories only</strong>, with <strong>Issues: read and write</strong>,
				<strong>Contents: read-only</strong> and Metadata: read-only (automatic); everything else none.
				There is no confirmation step: the model creates and edits issues directly, so the token's scope
				is the safety limit. Project boards are out of reach.
			</small>
		</section>

		<div class="actions">
			<button type="submit" class="primary" disabled={!dirty}>Save</button>
			<span class={['status', status.kind]} role="status">{status.text}</span>
		</div>
	</form>

	<section class="danger-zone">
		<h2>Data</h2>
		<p>Everything (settings, keys, conversations) lives only in this browser.</p>
		<button type="button" class="danger" onclick={clearAll}>Clear all data</button>
	</section>
</main>

<style>
	main {
		max-width: 40rem;
		margin: 0 auto;
		padding: 1.5rem 1rem 4rem;
	}
	.back {
		margin: 0;
	}
	section {
		margin-block: 1.5rem;
	}
	h2 {
		font-size: 1.05rem;
		margin-bottom: 0.5rem;
	}
	.field {
		margin-block: 0.9rem;
	}
	label {
		display: block;
		font-weight: 600;
		margin-bottom: 0.25rem;
	}
	label.check {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	small {
		display: block;
		color: var(--fg-muted);
		margin-top: 0.25rem;
	}
	.models-status {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.models-status small {
		margin-top: 0;
		flex: 1 1 16rem;
	}
	.secret {
		display: flex;
		gap: 0.5rem;
	}
	.warning {
		background: var(--warning-bg);
		color: var(--warning-fg);
		padding: 0.5rem 0.75rem;
		border-radius: var(--radius);
		font-size: 0.9rem;
	}
	.actions {
		display: flex;
		align-items: center;
		gap: 1rem;
	}
	.status.error {
		color: var(--danger);
	}
	.danger-zone {
		border-top: 1px solid var(--border);
		padding-top: 1rem;
	}
	.visually-hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
</style>
