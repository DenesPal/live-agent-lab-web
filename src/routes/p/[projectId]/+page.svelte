<script lang="ts">
	import { resolve } from '$app/paths';
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import InfoIcon from '@lucide/svelte/icons/info';
	import KeyRoundIcon from '@lucide/svelte/icons/key-round';
	import MicIcon from '@lucide/svelte/icons/mic';
	import MicOffIcon from '@lucide/svelte/icons/mic-off';
	import SquareIcon from '@lucide/svelte/icons/square';
	import ProjectNav from '#lib/components/ProjectNav.svelte';
	import ConversationView from '#lib/components/ConversationView.svelte';
	import LiveInput from '#lib/components/LiveInput.svelte';
	import * as Alert from '#lib/components/ui/alert/index.ts';
	import { Badge } from '#lib/components/ui/badge/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { IDLE, type UserInput } from '#lib/conversation/recorder.ts';
	import { live } from '#lib/state/live.svelte.ts';
	import { projects } from '#lib/state/projects.svelte.ts';
	import { settings } from '#lib/state/settings.svelte.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const project = $derived(projects.get(data.projectId));
	/** The live (or last) conversation belongs to this project. */
	const mine = $derived(live.projectId === data.projectId);
	/** A session is running in another project. */
	const busyElsewhere = $derived(live.active && !mine);
	const snapshot = $derived(mine ? live.snapshot : IDLE);
	const status = $derived(snapshot.status);
	/** Show the muted banner only while this project's session runs. */
	const muted = $derived(mine && live.active && snapshot.muted);
	const otherProject = $derived(live.projectId ? projects.get(live.projectId) : undefined);

	const statusText: Record<typeof status, string> = {
		idle: 'Ready',
		connecting: 'Connecting…',
		live: 'Live: talk any time',
		closing: 'Closing…',
		ended: 'Ended',
		error: 'Error'
	};

	let starting = $state(false);

	function sendInput(input: UserInput) {
		return live.sendInput(input);
	}

	async function start() {
		if (!project) return;
		starting = true;
		try {
			await live.start($state.snapshot(settings.current), $state.snapshot(project));
		} finally {
			starting = false;
		}
	}
</script>

<svelte:head>
	<title>{project?.name ?? 'Project'} · Planning colleague</title>
</svelte:head>

<section class="flex min-h-0 w-full min-w-0 flex-1 flex-col px-6 py-4">
	<ProjectNav
		projectId={data.projectId}
		name={project?.name}
		current="conversation"
		live={mine && live.active}
	/>
	<header class="flex items-start justify-between gap-4">
		<h1 class="mb-3 text-2xl font-semibold tracking-tight">
			{status === 'idle' ? 'New conversation' : 'Conversation'}
		</h1>
		<Badge
			variant={status === 'live' ? 'destructive' : status === 'error' ? 'outline' : 'secondary'}
			class={['mt-1.5', status === 'error' && 'border-destructive text-destructive']}
			role="status"
		>
			{#if status === 'live'}<span class="size-1.5 animate-pulse rounded-full bg-current"
				></span>{/if}
			{#if muted && status === 'live'}
				Live: microphone muted
			{:else if muted}
				{statusText[status]} (microphone muted)
			{:else}
				{statusText[status]}
			{/if}
		</Badge>
	</header>

	{#if muted}
		<Alert.Root
			variant="warning"
			role={null}
			class="mb-3 border-2 px-4 py-3 text-base has-[>svg]:grid-cols-[calc(var(--spacing)*5.5)_1fr] [&>svg]:size-5.5 [&>svg]:translate-y-0"
		>
			<MicOffIcon aria-hidden="true" />
			<Alert.Description class="text-base">
				<span>
					<strong>Microphone muted.</strong> The colleague can't hear you. Press Unmute to talk.
				</span>
			</Alert.Description>
		</Alert.Root>
	{/if}

	{#if snapshot.error}
		<Alert.Root variant="destructive" class="mb-3 border-destructive">
			<CircleAlertIcon aria-hidden="true" />
			<Alert.Description>{snapshot.error}</Alert.Description>
		</Alert.Root>
	{/if}

	{#if mine && live.hook.status !== 'idle'}
		<p
			class={[
				'mb-2 text-sm',
				live.hook.status === 'error' ? 'text-destructive' : 'text-muted-foreground'
			]}
			role="status"
		>
			{#if live.hook.status === 'running'}
				Summarising the conversation and updating memory…
			{:else if live.hook.status === 'done'}
				{live.hook.summarySaved ? 'Summary saved.' : 'No summary came back.'}
				{live.hook.memoryUpdated ? 'Memory updated.' : 'Memory unchanged.'}
				<a href={resolve('/p/[projectId]/memory', { projectId: data.projectId })}>Open memory</a>
			{:else}
				Couldn't summarise: {live.hook.message} The transcript is saved.
			{/if}
		</p>
	{/if}

	{#if live.waitingForSummary}
		<p class="text-muted-foreground mb-2 text-sm" role="status">
			Finishing the summary of a conversation a reload cut off, then starting…
		</p>
	{/if}

	{#if busyElsewhere && live.projectId}
		<Alert.Root variant="warning" role={null} class="mb-3">
			<InfoIcon aria-hidden="true" />
			<Alert.Description>
				<p>
					A conversation is running in
					<a href={resolve('/p/[projectId]', { projectId: live.projectId })}>
						{otherProject?.name ?? 'another project'}
					</a>. Stop it before starting one here.
				</p>
			</Alert.Description>
		</Alert.Root>
	{/if}

	{#if status === 'idle' && !settings.ready}
		<Alert.Root variant="warning" role={null} class="mb-3">
			<KeyRoundIcon aria-hidden="true" />
			<Alert.Description>
				<p>
					Add your {settings.missing.join(', ')} in <a href={resolve('/settings')}>Settings</a> to start.
				</p>
			</Alert.Description>
		</Alert.Root>
	{/if}

	{#if status !== 'idle'}
		<ConversationView
			fragments={snapshot.fragments}
			toolCalls={snapshot.toolCalls}
			drafts={snapshot.drafts}
			issueCards={snapshot.issueCards}
			live={live.active}
			{muted}
			startedAt={snapshot.conversation?.startedAt}
		/>
	{:else}
		<div class="text-muted-foreground flex-1">
			<p>
				Press <strong>Start</strong> and talk a project through. The colleague listens hands-free;
				press
				<strong>Stop</strong> when you're done. Conversations are saved in this browser.
			</p>
		</div>
	{/if}

	{#if mine && live.active}
		<!-- Only while live: text and images go to the model through the open session (#117). -->
		<LiveInput onsend={sendInput} budget={() => live.imageBudget()} disabled={status !== 'live'} />
	{/if}

	<footer class="flex items-center gap-3 border-t pt-3">
		{#if live.active && mine}
			<Button
				variant="destructive"
				class="min-w-28"
				onclick={() => live.stop()}
				disabled={status === 'closing'}
			>
				<SquareIcon aria-hidden="true" />
				Stop
			</Button>
			<Button
				variant="outline"
				class={[
					'min-w-28',
					muted &&
						'border-warning-border bg-warning text-warning-foreground hover:bg-warning/80 hover:text-warning-foreground dark:border-warning-border dark:bg-warning dark:hover:bg-warning/80 font-semibold'
				]}
				onclick={() => live.toggleMute()}
				disabled={status === 'closing'}
			>
				{#if muted}<MicIcon aria-hidden="true" />{:else}<MicOffIcon aria-hidden="true" />{/if}
				{muted ? 'Unmute' : 'Mute'}
			</Button>
		{:else if status === 'ended' || status === 'error'}
			<Button variant="outline" onclick={() => live.reset()}>New conversation</Button>
			{#if snapshot.conversation}
				<a href={resolve('/c/[id]', { id: snapshot.conversation.id })}>Open saved conversation</a>
			{/if}
		{:else}
			<Button
				class="min-w-28 disabled:pointer-events-auto disabled:cursor-not-allowed"
				onclick={start}
				disabled={!settings.ready || starting || live.starting || busyElsewhere || !project}
				title={settings.ready ? undefined : 'Set your OpenAI API key in Settings first'}
			>
				<MicIcon aria-hidden="true" />
				Start
			</Button>
		{/if}
	</footer>
</section>
