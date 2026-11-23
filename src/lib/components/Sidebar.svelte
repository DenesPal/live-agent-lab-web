<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import AudioLinesIcon from '@lucide/svelte/icons/audio-lines';
	import NotebookPenIcon from '@lucide/svelte/icons/notebook-pen';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import SettingsIcon from '@lucide/svelte/icons/settings';
	import { SvelteSet } from 'svelte/reactivity';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { conversations } from '#lib/state/conversations.svelte.ts';
	import { live } from '#lib/state/live.svelte.ts';
	import { projects } from '#lib/state/projects.svelte.ts';
	import { settings } from '#lib/state/settings.svelte.ts';
	import type { Conversation, Project } from '#lib/store/index.ts';

	let { onnavigate }: { onnavigate?: () => void } = $props();

	const dateFormat = new Intl.DateTimeFormat(undefined, {
		month: 'short',
		day: 'numeric',
		hour: '2-digit',
		minute: '2-digit'
	});

	// The stop hook's short title, else the first user words, else the date.
	const label = (c: Conversation) =>
		c.title?.trim() || `Conversation ${dateFormat.format(c.startedAt)}`;
	const liveId = $derived(live.active ? live.snapshot.conversation?.id : undefined);
	const liveProjectId = $derived(live.active ? live.projectId : undefined);
	const byProject = $derived.by(() => {
		const groups: Record<string, Conversation[]> = {};
		for (const c of conversations.list) (groups[c.projectId] ??= []).push(c);
		return groups;
	});
	const currentProjectId = $derived(page.params.projectId);
	/** Projects whose conversation history is shown; all collapsed by default. */
	const expanded = new SvelteSet<string>();

	/** The conversation last auto-expanded for, so a manual collapse sticks. */
	let autoExpandedFor: string | undefined;

	// Open the history that holds the conversation on screen or the live one,
	// once per conversation, so "you are here" stays visible.
	$effect(() => {
		const id = page.params.id ?? liveId;
		if (!id || id === autoExpandedFor) return;
		const c = conversations.list.find((c) => c.id === id);
		if (!c) return;
		autoExpandedFor = id;
		expanded.add(c.projectId);
	});

	function toggleHistory(projectId: string) {
		if (expanded.has(projectId)) expanded.delete(projectId);
		else expanded.add(projectId);
	}

	function newConversation(projectId: string) {
		if (live.projectId === projectId) live.reset();
		onnavigate?.();
	}

	/**
	 * The New conversation button: opens the new conversation screen (the link
	 * navigates) and starts the conversation at once. Without the settings a
	 * session needs, or while one runs, it only opens the screen, which says why.
	 */
	function startConversation(e: MouseEvent, project: Project) {
		// Open in a new tab or window: leave this tab alone, nothing starts here.
		if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
		newConversation(project.id);
		if (!settings.ready || live.active) return;
		void live.start($state.snapshot(settings.current), $state.snapshot(project));
	}

	async function newProject() {
		const p = await projects.create();
		onnavigate?.();
		await goto(resolve('/p/[projectId]/settings', { projectId: p.id }));
	}
</script>

<nav aria-label="Projects and conversations" class="flex h-full flex-col gap-2 p-3">
	<div class="-mx-1 flex-1 overflow-y-auto px-1">
		{#each projects.list as project (project.id)}
			{@const open = expanded.has(project.id)}
			{@const history = byProject[project.id] ?? []}
			{@const isLive = liveProjectId === project.id}
			<section class="mb-3">
				<div
					class={[
						'group/project flex items-center gap-0.5 rounded-md',
						currentProjectId === project.id && 'bg-sidebar-accent'
					]}
				>
					<button
						type="button"
						class="text-muted-foreground enabled:hover:text-sidebar-foreground flex size-7 shrink-0 items-center justify-center rounded-md disabled:cursor-default disabled:opacity-35"
						aria-expanded={open}
						aria-controls="history-{project.id}"
						aria-label="{open ? 'Hide' : 'Show'} conversations in {project.name}"
						title={history.length ? undefined : 'No conversations yet'}
						disabled={!history.length}
						onclick={() => toggleHistory(project.id)}
					>
						<ChevronRightIcon
							class={['size-4 transition-transform duration-150', open && 'rotate-90']}
							aria-hidden="true"
						/>
					</button>
					<a
						class="text-sidebar-foreground flex-1 truncate py-1.5 pr-2 text-sm font-semibold no-underline"
						href={resolve('/p/[projectId]', { projectId: project.id })}
						title="New conversation in {project.name}"
						onclick={() => newConversation(project.id)}
					>
						{project.name}
					</a>
					<!-- First and tinted, so it stands out from Memory and Settings; while
					     this project's conversation runs it takes the Stop button's color. -->
					<a
						class={[
							'flex size-7 items-center justify-center rounded-md',
							isLive
								? 'bg-destructive hover:bg-destructive/90 dark:bg-destructive/60 text-white'
								: 'text-primary bg-primary/10 hover:bg-primary/20'
						]}
						href={resolve('/p/[projectId]', { projectId: project.id })}
						title={isLive ? 'Live conversation' : 'New conversation'}
						aria-label="{isLive ? 'Live' : 'New'} conversation in {project.name}"
						onclick={(e) => startConversation(e, project)}
					>
						<AudioLinesIcon class="size-4" aria-hidden="true" />
					</a>
					<a
						class="text-muted-foreground hover:text-sidebar-foreground hover:bg-sidebar-accent flex size-7 items-center justify-center rounded-md"
						href={resolve('/p/[projectId]/memory', { projectId: project.id })}
						title="Project memory"
						aria-label="Memory for {project.name}"
						onclick={() => onnavigate?.()}
					>
						<NotebookPenIcon class="size-4" aria-hidden="true" />
					</a>
					<a
						class="text-muted-foreground hover:text-sidebar-foreground hover:bg-sidebar-accent flex size-7 items-center justify-center rounded-md"
						href={resolve('/p/[projectId]/settings', { projectId: project.id })}
						title="Project settings"
						aria-label="Settings for {project.name}"
						onclick={() => onnavigate?.()}
					>
						<SettingsIcon class="size-4" aria-hidden="true" />
					</a>
				</div>
				<ul
					id="history-{project.id}"
					class="mt-0.5 pl-3"
					aria-label="Conversations in {project.name}"
					hidden={!open}
				>
					{#each history as c (c.id)}
						{@const href =
							c.id === liveId
								? resolve('/p/[projectId]', { projectId: project.id })
								: resolve('/c/[id]', { id: c.id })}
						{@const current = page.params.id === c.id}
						<li>
							<a
								{href}
								class={[
									'text-sidebar-foreground hover:bg-sidebar-accent block rounded-md px-2 py-1.5 no-underline',
									current && 'bg-sidebar-accent'
								]}
								aria-current={current ? 'page' : undefined}
								title={c.summary ?? label(c)}
								onclick={() => onnavigate?.()}
							>
								<span class="title block truncate text-sm">{label(c)}</span>
								<span class="text-muted-foreground text-xs">
									{#if c.id === liveId}<span class="text-destructive font-medium">
											● live{live.snapshot.muted ? ' (muted)' : ''}
										</span>{:else}{dateFormat.format(c.startedAt)}{/if}
								</span>
							</a>
						</li>
					{/each}
				</ul>
			</section>
		{/each}
	</div>

	<Button variant="outline" class="justify-start" onclick={newProject}>
		<PlusIcon aria-hidden="true" />
		New project
	</Button>
	<Button
		variant="ghost"
		class="justify-start"
		href={resolve('/settings')}
		onclick={() => onnavigate?.()}
	>
		<SettingsIcon aria-hidden="true" />
		Settings
	</Button>
</nav>
