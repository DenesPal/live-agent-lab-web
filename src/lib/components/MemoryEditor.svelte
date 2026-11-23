<script lang="ts">
	import { beforeNavigate } from '$app/navigation';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import * as Alert from '#lib/components/ui/alert/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Card from '#lib/components/ui/card/index.ts';
	import { Textarea } from '#lib/components/ui/textarea/index.ts';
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

<Card.Root class="my-5 gap-4">
	<Card.Header>
		<Card.Title><h2 class="text-base">{title}</h2></Card.Title>
		<Card.Description>{hint}</Card.Description>
		<Card.Action>
			<span class="text-muted-foreground text-sm">≈ {tokens.toLocaleString()} tokens</span>
		</Card.Action>
	</Card.Header>
	<Card.Content class="grid gap-3">
		<Textarea
			bind:value={draft}
			rows={12}
			class="field-sizing-fixed font-mono text-sm md:text-sm"
			spellcheck="true"
			disabled={!ready}
			placeholder={ready ? 'Nothing remembered yet.' : 'Loading…'}
		/>
		{#if changedElsewhere}
			<Alert.Root variant="warning" role={null}>
				<TriangleAlertIcon aria-hidden="true" />
				<Alert.Description class="flex flex-wrap items-center gap-2">
					This memory was updated while you were editing.
					<Button variant="outline" size="sm" onclick={discard}>Load the new version</Button>
				</Alert.Description>
			</Alert.Root>
		{/if}
		{#if error}<p class="text-destructive text-sm" role="alert">{error}</p>{/if}
		<div class="flex flex-wrap items-center gap-3">
			<Button onclick={save} disabled={!dirty || saving}>
				{changedElsewhere ? 'Overwrite' : 'Save'}
			</Button>
			{#if dirty}<Button variant="outline" onclick={discard}>Discard changes</Button>{/if}
			{#if doc.updatedAt}
				<span class="text-muted-foreground text-sm">
					Updated {new Date(doc.updatedAt).toLocaleString()}
				</span>
			{/if}
		</div>
	</Card.Content>
</Card.Root>
