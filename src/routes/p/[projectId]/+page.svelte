<script lang="ts">
	import { resolve } from '$app/paths';
	import Transcript from '#lib/components/Transcript.svelte';
	import { IDLE } from '#lib/conversation/recorder.ts';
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

<section class="pane">
	<header>
		<div>
			<p class="project">
				{project?.name}
				<a href={resolve('/p/[projectId]/memory', { projectId: data.projectId })}>Memory</a>
				<a href={resolve('/p/[projectId]/settings', { projectId: data.projectId })}>
					Project settings
				</a>
			</p>
			<h1>{status === 'idle' ? 'New conversation' : 'Conversation'}</h1>
		</div>
		<span class={['status', status]} role="status">
			{#if muted && status === 'live'}
				Live: microphone muted
			{:else if muted}
				{statusText[status]} (microphone muted)
			{:else}
				{statusText[status]}
			{/if}
		</span>
	</header>

	{#if muted}
		<p class="muted-banner">
			<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
				<path
					fill="currentColor"
					d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-8.6 3.5l-1.4 1.4A7 7 0 0 0 11 17.9V21h2v-3.1A7 7 0 0 0 19 11h-2ZM3.3 2.3 2 3.7l18.3 18.3 1.4-1.4L3.3 2.3Z"
				/>
			</svg>
			<span>
				<strong>Microphone muted.</strong> The colleague can't hear you. Press Unmute to talk.
			</span>
		</p>
	{/if}

	{#if snapshot.error}
		<p class="error" role="alert">{snapshot.error}</p>
	{/if}

	{#if mine && live.hook.status !== 'idle'}
		<p class={['hook', live.hook.status]} role="status">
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
		<p class="hook running" role="status">
			Finishing the summary of a conversation a reload cut off, then starting…
		</p>
	{/if}

	{#if busyElsewhere && live.projectId}
		<p class="notice">
			A conversation is running in
			<a href={resolve('/p/[projectId]', { projectId: live.projectId })}>
				{otherProject?.name ?? 'another project'}
			</a>. Stop it before starting one here.
		</p>
	{/if}

	{#if status === 'idle' && !settings.ready}
		<p class="notice">
			Add your {settings.missing.join(', ')} in <a href={resolve('/settings')}>Settings</a> to start.
		</p>
	{/if}

	{#if status !== 'idle'}
		<Transcript
			fragments={snapshot.fragments}
			toolCalls={snapshot.toolCalls}
			drafts={snapshot.drafts}
			live={live.active}
			{muted}
		/>
	{:else}
		<div class="intro">
			<p>
				Press <strong>Start</strong> and talk a project through. The colleague listens hands-free;
				press
				<strong>Stop</strong> when you're done. Conversations are saved in this browser.
			</p>
		</div>
	{/if}

	<footer>
		{#if live.active && mine}
			<button
				type="button"
				class="primary stop"
				onclick={() => live.stop()}
				disabled={status === 'closing'}
			>
				Stop
			</button>
			<button
				type="button"
				class={['mute', { on: muted }]}
				onclick={() => live.toggleMute()}
				disabled={status === 'closing'}
			>
				{muted ? 'Unmute' : 'Mute'}
			</button>
		{:else if status === 'ended' || status === 'error'}
			<button type="button" onclick={() => live.reset()}>New conversation</button>
			{#if snapshot.conversation}
				<a href={resolve('/c/[id]', { id: snapshot.conversation.id })}>Open saved conversation</a>
			{/if}
		{:else}
			<button
				type="button"
				class="primary"
				onclick={start}
				disabled={!settings.ready || starting || busyElsewhere || !project}
				title={settings.ready ? undefined : 'Set your OpenAI API key in Settings first'}
			>
				Start
			</button>
		{/if}
	</footer>
</section>

<style>
	.pane {
		display: flex;
		flex-direction: column;
		flex: 1;
		min-height: 0;
		max-width: 52rem;
		width: 100%;
		margin: 0 auto;
		padding: 1rem 1.5rem;
	}
	header {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 1rem;
	}
	h1 {
		font-size: 1.3rem;
		margin: 0 0 0.5rem;
	}
	.project {
		margin: 0.5rem 0 0;
		font-size: 0.85rem;
		color: var(--fg-muted);
		display: flex;
		gap: 0.75rem;
	}
	.status {
		font-size: 0.85rem;
		color: var(--fg-muted);
	}
	.status.live {
		color: var(--danger);
		font-weight: 600;
	}
	.status.error {
		color: var(--danger);
	}
	.error {
		color: var(--danger);
		border: 1px solid var(--danger);
		border-radius: var(--radius);
		padding: 0.5rem 0.75rem;
	}
	.notice {
		background: var(--warning-bg);
		color: var(--warning-fg);
		padding: 0.5rem 0.75rem;
		border-radius: var(--radius);
	}
	.intro {
		flex: 1;
		color: var(--fg-muted);
	}
	footer {
		display: flex;
		align-items: center;
		gap: 1rem;
		padding-top: 0.75rem;
		border-top: 1px solid var(--border);
	}
	footer button {
		min-width: 7rem;
	}
	.stop {
		background: var(--danger);
		border-color: var(--danger);
	}
	.mute.on {
		background: var(--warning-bg);
		color: var(--warning-fg);
		border-color: var(--warning-fg);
		font-weight: 600;
	}
	.muted-banner {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		margin: 0.25rem 0 0.75rem;
		padding: 0.75rem 1rem;
		font-size: 1.05rem;
		background: var(--warning-bg);
		color: var(--warning-fg);
		border: 2px solid var(--warning-fg);
		border-radius: var(--radius);
	}
	.muted-banner svg {
		flex: none;
	}
	.hook {
		font-size: 0.9rem;
		color: var(--fg-muted);
		margin: 0.25rem 0 0.5rem;
	}
	.hook.error {
		color: var(--danger);
	}
</style>
