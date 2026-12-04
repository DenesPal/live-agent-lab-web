<script lang="ts">
	import { resolve } from '$app/paths';
	import EyeIcon from '@lucide/svelte/icons/eye';
	import EyeOffIcon from '@lucide/svelte/icons/eye-off';
	import RefreshCwIcon from '@lucide/svelte/icons/refresh-cw';
	import Trash2Icon from '@lucide/svelte/icons/trash-2';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import CostTotals from '#lib/components/CostTotals.svelte';
	import LanguageSelect from '#lib/components/LanguageSelect.svelte';
	import ModelSelect from '#lib/components/ModelSelect.svelte';
	import VoiceSelect from '#lib/components/VoiceSelect.svelte';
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
	import { usageTotals } from '#lib/state/usage.svelte.ts';
	import type { Settings } from '#lib/store/index.ts';

	const snapshot = (): Settings => ({ ...settings.current });
	let draft = $state<Settings>(snapshot());
	/** Bumped when the form is replaced by the saved values, so the dropdowns close "Other". */
	let revision = $state(0);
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

	// The global cost counter: read on opening, and again when a conversation ends or its summary
	// has been counted (the status values are only read to rerun this).
	const liveStatus = $derived(live.snapshot.status);
	const hookStatus = $derived(live.hook.status);
	$effect(() => {
		void [liveStatus, hookStatus, live.repaired];
		void usageTotals.refresh();
	});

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
			revision++;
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
			revision++;
			live.reset();
			usageTotals.forget();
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
						{revision}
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
						{revision}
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
						{revision}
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
					<VoiceSelect id="voice" label="Voice" bind:value={draft.voice} {revision} />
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
				<div class="grid gap-2">
					<div class="flex items-center gap-3">
						<Switch
							id="whiteboard"
							bind:checked={draft.whiteboard}
							aria-describedby="whiteboard-help"
						/>
						<Label for="whiteboard">Whiteboard</Label>
					</div>
					<small id="whiteboard-help" class="text-muted-foreground">
						Lets the colleague draw diagrams, charts and pictures (as SVG, or Mermaid when you ask
						for it) on a whiteboard next to the conversation. It draws in your browser and costs
						nothing beyond the tokens. Projects can override this.
					</small>
				</div>
				<div class="grid gap-2">
					<Label for="delegation-mode">Delegation mode</Label>
					<NativeSelect.Root
						id="delegation-mode"
						class="w-full"
						bind:value={draft.delegationMode}
						aria-describedby="delegation-mode-help"
					>
						<NativeSelect.Option value="responses">Responses (default)</NativeSelect.Option>
						<NativeSelect.Option value="client">Client</NativeSelect.Option>
					</NativeSelect.Root>
					<small id="delegation-mode-help" class="text-muted-foreground">
						Who runs the reasoning model's work. Responses: GPT-Live calls it itself. Client: the
						app gives it the recent transcript and runs its tool loop in your browser, and the voice
						only gets a short summary of the answer. Projects can override this, and a change
						affects new conversations only.
					</small>
				</div>
				<div class="grid gap-2">
					<div class="flex items-center gap-3">
						<Switch
							id="service-tier"
							checked={draft.serviceTier === 'priority'}
							onCheckedChange={(on) => (draft.serviceTier = on ? 'priority' : '')}
							aria-describedby="service-tier-help"
						/>
						<Label for="service-tier">Priority processing</Label>
					</div>
					<small id="service-tier-help" class="text-muted-foreground">
						Asks OpenAI to run the reasoning model's requests with priority for lower latency. It
						costs more per token, and the cost estimate here doesn't include the surcharge.
					</small>
				</div>
				<CostTotals
					totals={usageTotals.totals}
					error={usageTotals.error}
					onreset={() => usageTotals.reset()}
				/>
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
					<LanguageSelect id="conversation-language" bind:value={draft.conversationLanguage} />
				</div>
				<div class="grid gap-2">
					<Label for="global-instructions">Global instructions</Label>
					<Textarea
						class="field-sizing-fixed"
						id="global-instructions"
						bind:value={draft.globalInstructions}
						rows={5}
						placeholder="Anything the assistant should know or do in every project."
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
				<strong>Saved only in this browser.</strong> Settings, keys, conversations and memory are stored
				here, never on a server of ours. This app has none.
			</Card.Description>
		</Card.Header>
		<Card.Content class="grid justify-items-start gap-4">
			<small class="text-muted-foreground">
				During a session, OpenAI receives what it needs to answer you: your OpenAI key, the
				conversation, and your memory. If you add a GitHub token, it is also sent to OpenAI at every
				session start, because OpenAI runs the GitHub tools.
			</small>
			<Button variant="destructive" onclick={clearAll}>
				<Trash2Icon aria-hidden="true" />
				Clear all data
			</Button>
		</Card.Content>
	</Card.Root>
</main>
