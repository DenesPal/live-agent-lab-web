<script lang="ts">
	import { resolve } from '$app/paths';
	import EyeIcon from '@lucide/svelte/icons/eye';
	import EyeOffIcon from '@lucide/svelte/icons/eye-off';
	import RefreshCwIcon from '@lucide/svelte/icons/refresh-cw';
	import Trash2Icon from '@lucide/svelte/icons/trash-2';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import ModelSelect from '#lib/components/ModelSelect.svelte';
	import * as Alert from '#lib/components/ui/alert/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Card from '#lib/components/ui/card/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import * as NativeSelect from '#lib/components/ui/native-select/index.ts';
	import { Switch } from '#lib/components/ui/switch/index.ts';
	import { Textarea } from '#lib/components/ui/textarea/index.ts';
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
	<div class="grid gap-2">
		<Label for={id}>{label}</Label>
		<div class="flex gap-2">
			{#if id === 'openai-key'}
				<Input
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
				<Input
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
			<Button variant="outline" aria-controls={id} aria-pressed={shown} onclick={toggle}>
				{#if shown}<EyeOffIcon aria-hidden="true" />{:else}<EyeIcon aria-hidden="true" />{/if}
				{shown ? 'Hide' : 'Show'}<span class="sr-only"> {label}</span>
			</Button>
		</div>
	</div>
{/snippet}

<main class="mx-auto w-full max-w-160 px-4 pt-6 pb-16">
	<p><a href={resolve('/')}>← Back</a></p>
	<h1 class="mt-2 mb-6 text-2xl font-semibold tracking-tight">Settings</h1>

	<form onsubmit={save} class="grid gap-6">
		<Card.Root>
			<Card.Header>
				<Card.Title class="text-base"><h2>OpenAI</h2></Card.Title>
			</Card.Header>
			<Card.Content class="grid gap-5">
				<div class="grid gap-2">
					{@render secretField(
						'openai-key',
						'OpenAI API key',
						'sk-…',
						showKey,
						() => (showKey = !showKey),
						'openai-key-warning'
					)}
					<Alert.Root variant="warning" role={null} id="openai-key-warning">
						<TriangleAlertIcon aria-hidden="true" />
						<Alert.Description>
							The key is stored in this browser. Use a separate OpenAI project with a spend cap, and
							never share the key.
						</Alert.Description>
					</Alert.Root>
				</div>
				<div class="grid gap-2">
					<Label for="voice-model">Voice model</Label>
					<ModelSelect
						id="voice-model"
						label="Voice model"
						kind="voice"
						ids={models.ids}
						bind:value={draft.voiceModel}
						describedBy="models-status"
					/>
				</div>
				<div class="grid gap-2">
					<Label for="reasoning-model">Reasoning (delegation) model</Label>
					<ModelSelect
						id="reasoning-model"
						label="Reasoning (delegation) model"
						kind="text"
						ids={models.ids}
						bind:value={draft.reasoningModel}
						describedBy="models-status"
					/>
				</div>
				<div class="grid gap-2">
					<Label for="summary-model">Text model for summaries</Label>
					<ModelSelect
						id="summary-model"
						label="Text model for summaries"
						kind="text"
						ids={models.ids}
						bind:value={draft.summaryModel}
						describedBy="models-status"
					/>
				</div>
				<div class="flex flex-wrap items-center justify-between gap-2">
					<small
						id="models-status"
						class="text-muted-foreground flex-[1_1_16rem]"
						aria-live="polite"
					>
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
					<Button
						variant="outline"
						size="sm"
						disabled={!draft.openaiKey.trim() || baseChanged}
						onclick={() =>
							models.load({ openaiKey: draft.openaiKey, apiBase: settings.current.apiBase }, true)}
					>
						<RefreshCwIcon aria-hidden="true" />
						{keyChanged ? 'Load models for this key' : 'Refresh models'}
					</Button>
				</div>
				<div class="grid gap-2">
					<Label for="voice">Voice</Label>
					<Input
						id="voice"
						bind:value={draft.voice}
						spellcheck="false"
						placeholder="Provider default"
					/>
				</div>
				<div class="grid gap-2">
					<Label for="api-base">API base URL</Label>
					<Input
						id="api-base"
						bind:value={draft.apiBase}
						spellcheck="false"
						aria-describedby="api-base-help"
					/>
					<small id="api-base-help" class="text-muted-foreground">
						Leave as https://api.openai.com unless you run a session endpoint.
					</small>
				</div>
				<div class="grid gap-2">
					<div class="flex items-center gap-3">
						<Switch
							id="web-search"
							bind:checked={draft.webSearch}
							aria-describedby="web-search-help"
						/>
						<Label for="web-search">Web search</Label>
					</div>
					<small id="web-search-help" class="text-muted-foreground">
						Lets the colleague search the web and read pages (OpenAI's built-in tool). OpenAI bills
						each search on top of tokens. Turn it off if your reasoning model or OpenAI project
						doesn't support web search; otherwise conversations fail to start. Projects can override
						this.
					</small>
				</div>
			</Card.Content>
		</Card.Root>

		<Card.Root>
			<Card.Header>
				<Card.Title class="text-base"><h2>Conversation</h2></Card.Title>
			</Card.Header>
			<Card.Content class="grid gap-5">
				<div class="grid gap-2">
					<Label for="ui-language">Interface language</Label>
					<NativeSelect.Root id="ui-language" class="w-full" bind:value={draft.uiLanguage}>
						<NativeSelect.Option value="en">English</NativeSelect.Option>
					</NativeSelect.Root>
				</div>
				<div class="grid gap-2">
					<Label for="conversation-language">Conversation language</Label>
					<Input
						id="conversation-language"
						bind:value={draft.conversationLanguage}
						placeholder="Empty: the model decides (for example Hungarian)"
					/>
				</div>
				<div class="grid gap-2">
					<Label for="global-instructions">Global instructions</Label>
					<Textarea
						class="field-sizing-fixed"
						id="global-instructions"
						bind:value={draft.globalInstructions}
						rows={5}
						placeholder="Anything the colleague should always know or do."
					/>
				</div>
			</Card.Content>
		</Card.Root>

		<Card.Root>
			<Card.Header>
				<Card.Title class="text-base"><h2>GitHub</h2></Card.Title>
			</Card.Header>
			<Card.Content class="grid gap-2">
				{@render secretField(
					'github-token',
					'GitHub token',
					'github_pat_…',
					showToken,
					() => (showToken = !showToken),
					'github-token-help'
				)}
				<small id="github-token-help" class="text-muted-foreground">
					Lets the colleague read and create issues and read files in the repositories you list in a
					project's settings. Create a <strong>fine-grained</strong> personal access token for the
					<strong>selected repositories only</strong>, with
					<strong>Issues: read and write</strong>, <strong>Contents: read-only</strong> and Metadata:
					read-only (automatic); everything else none. There is no confirmation step: the model creates
					and edits issues directly, so the token's scope is the safety limit. Project boards are out
					of reach. GitHub calls run on OpenAI's side: when a project lists repositories, the token is
					sent to OpenAI (or your API base URL) at each Start, so OpenAI can call GitHub for you.
				</small>
			</Card.Content>
		</Card.Root>

		<div class="flex items-center gap-4">
			<Button type="submit" disabled={!dirty}>Save</Button>
			<span class={['text-sm', status.kind === 'error' && 'text-destructive']} role="status">
				{status.text}
			</span>
		</div>
	</form>

	<Card.Root class="border-destructive/40 mt-8">
		<Card.Header>
			<Card.Title class="text-base"><h2>Data</h2></Card.Title>
			<Card.Description>
				This app keeps settings, keys, conversations and memory only in this browser; it has no
				server of its own.
			</Card.Description>
		</Card.Header>
		<Card.Content class="grid justify-items-start gap-4">
			<div class="text-muted-foreground grid gap-1 text-sm">
				<p>What OpenAI receives:</p>
				<ul class="list-disc ps-5">
					<li>Every request: your OpenAI key.</li>
					<li>
						At Start: your instructions, project and repository names, memory and the last summary.
						If a project lists GitHub repositories and a token is set, also your GitHub token, so
						OpenAI can call GitHub for you.
					</li>
					<li>
						While talking: your voice, and the results of the colleague's tools. OpenAI stores the
						colleague's replies during the session under its usual retention.
					</li>
					<li>
						Afterwards (or on the next app open, if a reload cut the conversation off): the
						transcript and memory, to write the summary and update memory. That request tells OpenAI
						not to store the response; its usual abuse-monitoring retention still applies.
					</li>
				</ul>
				<p>
					Web searches and GitHub calls run on OpenAI's side. With a custom API base URL, that
					server gets the requests instead, and your voice goes wherever its reply points (usually
					OpenAI).
				</p>
			</div>
			<Button variant="destructive" onclick={clearAll}>
				<Trash2Icon aria-hidden="true" />
				Clear all data
			</Button>
		</Card.Content>
	</Card.Root>
</main>
