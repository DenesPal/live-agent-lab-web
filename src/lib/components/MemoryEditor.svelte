<script lang="ts">
	import { beforeNavigate } from '$app/navigation';
	import { estimateTokens } from '#lib/memory.ts';
	import type { Memory } from '#lib/store/index.ts';

	let {
		title,
		hint,
		doc,
		ready,
		onsave,
		tokens = $bindable(0)
	}: {
		title: string;
		hint: string;
		doc: Memory;
		/** False until the stored document has been read: typing before that would look like a conflict. */
		ready: boolean;
		onsave: (body: string) => Promise<void>;
		/** Token estimate of the draft, for the page's budget warning. */
		tokens?: number;
	} = $props();

	const initial = () => doc.body;
	let draft = $state(initial());
	let base = $state(initial());
	let saving = $state(false);
	let error = $state('');

	const dirty = $derived(draft !== base);
	/** Someone else (a tool, the stop hook) changed the document while editing. */
	const changedElsewhere = $derived(doc.body !== base && dirty);
	$effect(() => {
		tokens = estimateTokens(draft);
	});

	beforeNavigate((nav) => {
		if (!dirty) return;
		// On reload or tab close, cancel() shows the browser's own prompt.
		if (nav.type === 'leave' || !confirm(`Discard unsaved changes to ${title.toLowerCase()}?`)) {
			nav.cancel();
		}
	});

	// Follow outside changes while there are no local edits.
	$effect.pre(() => {
		const body = doc.body;
		if (body !== base && draft === base) {
			draft = body;
			base = body;
		}
	});

	async function save() {
		if (
			changedElsewhere &&
			!confirm('This memory changed while you were editing. Replace it with your version?')
		) {
			return;
		}
		// What was sent: text typed while saving stays a local edit.
		const body = draft;
		saving = true;
		error = '';
		try {
			await onsave(body);
			base = body;
		} catch (e) {
			error = `Could not save: ${e instanceof Error ? e.message : String(e)}`;
		} finally {
			saving = false;
		}
	}

	function discard() {
		draft = doc.body;
		base = doc.body;
	}
</script>

<section>
	<header>
		<h2>{title}</h2>
		<span class="tokens">≈ {tokens.toLocaleString()} tokens</span>
	</header>
	<p class="hint">{hint}</p>
	<textarea
		bind:value={draft}
		rows="12"
		spellcheck="true"
		disabled={!ready}
		placeholder={ready ? 'Nothing remembered yet.' : 'Loading…'}></textarea>
	{#if changedElsewhere}
		<p class="warn">
			This memory was updated while you were editing.
			<button type="button" onclick={discard}>Load the new version</button>
		</p>
	{/if}
	{#if error}<p class="error" role="alert">{error}</p>{/if}
	<div class="actions">
		<button type="button" class="primary" onclick={save} disabled={!dirty || saving}>
			{changedElsewhere ? 'Overwrite' : 'Save'}
		</button>
		{#if dirty}<button type="button" onclick={discard}>Discard changes</button>{/if}
		{#if doc.updatedAt}
			<span class="updated">Updated {new Date(doc.updatedAt).toLocaleString()}</span>
		{/if}
	</div>
</section>

<style>
	section {
		margin-block: 1.25rem;
	}
	header {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
	}
	h2 {
		font-size: 1.05rem;
		margin: 0;
	}
	.tokens,
	.updated,
	.hint {
		color: var(--fg-muted);
		font-size: 0.85rem;
	}
	.hint {
		margin: 0.25rem 0 0.5rem;
	}
	textarea {
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.9rem;
	}
	.actions {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		margin-top: 0.5rem;
	}
	.warn {
		background: var(--warning-bg);
		color: var(--warning-fg);
		padding: 0.5rem 0.75rem;
		border-radius: var(--radius);
	}
	.error {
		color: var(--danger);
	}
</style>
