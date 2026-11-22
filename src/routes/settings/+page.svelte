<script lang="ts">
	import { resolve } from '$app/paths';
	import { normalizeSettings } from '#lib/settings.ts';
	import { settings } from '#lib/state/settings.svelte.ts';
	import type { Settings } from '#lib/store/index.ts';

	const snapshot = (): Settings => ({ ...settings.current });
	let draft = $state<Settings>(snapshot());
	let showKey = $state(false);
	let showToken = $state(false);
	let status = $state<{ kind: 'idle' | 'saved' | 'error'; text: string }>({
		kind: 'idle',
		text: ''
	});

	const dirty = $derived(JSON.stringify(draft) !== JSON.stringify(settings.current));

	async function save(event: SubmitEvent) {
		event.preventDefault();
		try {
			const next = normalizeSettings($state.snapshot(draft));
			await settings.save(next);
			draft = snapshot();
			status = { kind: 'saved', text: 'Saved.' };
		} catch (e) {
			status = {
				kind: 'error',
				text: `Could not save: ${e instanceof Error ? e.message : String(e)}`
			};
		}
	}

	async function clearAll() {
		if (
			!confirm(
				'Delete all settings, keys and conversations stored in this browser? This cannot be undone.'
			)
		) {
			return;
		}
		try {
			await settings.clearAll();
			draft = snapshot();
			status = { kind: 'saved', text: 'All data cleared.' };
		} catch (e) {
			status = {
				kind: 'error',
				text: `Could not clear: ${e instanceof Error ? e.message : String(e)}`
			};
		}
	}
</script>

<svelte:head>
	<title>Settings · Planning colleague</title>
</svelte:head>

<main>
	<p class="back"><a href={resolve('/')}>← Back</a></p>
	<h1>Settings</h1>

	<form onsubmit={save}>
		<section>
			<h2>OpenAI</h2>
			<label>
				<span>OpenAI API key</span>
				<span class="secret">
					<input
						type={showKey ? 'text' : 'password'}
						bind:value={draft.openaiKey}
						autocomplete="off"
						spellcheck="false"
						placeholder="sk-…"
					/>
					<button type="button" onclick={() => (showKey = !showKey)}>
						{showKey ? 'Hide' : 'Show'}
					</button>
				</span>
			</label>
			<p class="warning">
				The key is stored in this browser. Use a separate OpenAI project with a spend cap, and never
				share the key.
			</p>
			<label>
				<span>Voice model</span>
				<input bind:value={draft.voiceModel} spellcheck="false" />
			</label>
			<label>
				<span>Reasoning (delegation) model</span>
				<input bind:value={draft.reasoningModel} spellcheck="false" />
			</label>
			<label>
				<span>Text model for summaries</span>
				<input bind:value={draft.summaryModel} spellcheck="false" />
			</label>
			<label>
				<span>Voice</span>
				<input bind:value={draft.voice} spellcheck="false" placeholder="Provider default" />
			</label>
			<label>
				<span>API base URL</span>
				<input bind:value={draft.apiBase} spellcheck="false" />
				<small>Leave as https://api.openai.com unless you run a session endpoint.</small>
			</label>
		</section>

		<section>
			<h2>Conversation</h2>
			<label>
				<span>Interface language</span>
				<select bind:value={draft.uiLanguage}>
					<option value="en">English</option>
				</select>
			</label>
			<label>
				<span>Conversation language</span>
				<input
					bind:value={draft.conversationLanguage}
					placeholder="Empty: the model decides (for example Hungarian)"
				/>
			</label>
			<label>
				<span>Global instructions</span>
				<textarea
					bind:value={draft.globalInstructions}
					rows="5"
					placeholder="Anything the colleague should always know or do."></textarea>
			</label>
		</section>

		<section>
			<h2>GitHub</h2>
			<label>
				<span>GitHub token</span>
				<span class="secret">
					<input
						type={showToken ? 'text' : 'password'}
						bind:value={draft.githubToken}
						autocomplete="off"
						spellcheck="false"
						placeholder="github_pat_…"
					/>
					<button type="button" onclick={() => (showToken = !showToken)}>
						{showToken ? 'Hide' : 'Show'}
					</button>
				</span>
				<small>
					Used from milestone 3. Fine-grained token, selected test repos only: Issues read/write,
					Contents read-only, Metadata read-only, everything else none.
				</small>
			</label>
		</section>

		<div class="actions">
			<button type="submit" class="primary" disabled={!dirty}>Save</button>
			{#if status.kind !== 'idle'}
				<span class={['status', status.kind]} role="status">{status.text}</span>
			{/if}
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
	label {
		display: block;
		margin-block: 0.9rem;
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
</style>
