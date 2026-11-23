<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import AudioLinesIcon from '@lucide/svelte/icons/audio-lines';
	import NotebookPenIcon from '@lucide/svelte/icons/notebook-pen';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import SettingsIcon from '@lucide/svelte/icons/settings';
	import Trash2Icon from '@lucide/svelte/icons/trash-2';
	import XIcon from '@lucide/svelte/icons/x';
	import { tick } from 'svelte';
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

	/** The conversation whose card asks "Delete?", if any; one at a time. */
	let confirming = $state<string | undefined>();
	/** The conversation being deleted right now: its buttons wait. */
	let deleting = $state<string | undefined>();
	let deleteError = $state<{ id: string; message: string } | undefined>();
	/** Read out by screen readers once a conversation is gone. */
	let announcement = $state('');
	let nav: HTMLElement | undefined = $state();

	/** Moves focus to the element carrying `data-<name>="<id>"` once the DOM has updated. */
	const focusLater = async (name: string, id: string) => {
		await tick();
		const found = Array.from(nav?.querySelectorAll<HTMLElement>(`[data-${name}]`) ?? []).find(
			(el) => el.getAttribute(`data-${name}`) === id
		);
		found?.focus();
	};
	const escapeToCancel = (e: KeyboardEvent, c: Conversation) => {
		if (e.key !== 'Escape') return;
		e.stopPropagation();
		cancelDelete(c);
	};

	function askToDelete(c: Conversation) {
		// The running conversation can only go once it has stopped.
		if (c.id === liveId || deleting) return;
		deleteError = undefined;
		confirming = c.id;
		// The safe button is under the pointer or the key, so a second press backs out.
		void focusLater('cancel-delete', c.id);
	}

	function cancelDelete(c: Conversation) {
		if (deleting) return;
		confirming = undefined;
		void focusLater('delete', c.id);
	}

	async function confirmDelete(c: Conversation, siblings: Conversation[]) {
		if (deleting || c.id === liveId) return;
		const name = label(c);
		const at = siblings.findIndex((s) => s.id === c.id);
		const next = siblings[at + 1] ?? siblings[at - 1];
		deleting = c.id;
		try {
			await conversations.remove(c.id);
		} catch (e) {
			deleteError = { id: c.id, message: e instanceof Error ? e.message : String(e) };
			confirming = undefined;
			void focusLater('delete', c.id);
			return;
		} finally {
			deleting = undefined;
		}
		confirming = undefined;
		live.forget(c.id);
		// Emptied first, so the same text again (two untitled ones) is announced again.
		announcement = '';
		await tick();
		announcement = `Deleted conversation ${name}.`;
		// Read now, not before the delete: the user may have moved on meanwhile.
		// If the page still shows the conversation that is gone, go to its project.
		if (page.params.id === c.id) await goto(resolve('/p/[projectId]', { projectId: c.projectId }));
		if (next) void focusLater('conversation', next.id);
		else void focusLater('project-link', c.projectId);
	}

	async function newProject() {
		const p = await projects.create();
		onnavigate?.();
		await goto(resolve('/p/[projectId]/settings', { projectId: p.id }));
	}
</script>

<nav bind:this={nav} aria-label="Projects and conversations" class="flex h-full flex-col gap-2 p-3">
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
						data-project-link={project.id}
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
						{@const isLiveCard = c.id === liveId}
						{@const asking = confirming === c.id}
						{@const failure = deleteError?.id === c.id ? deleteError.message : undefined}
						<li>
							<div class="group/card relative">
								<a
									{href}
									class={[
										'text-sidebar-foreground hover:bg-sidebar-accent block rounded-md px-2 py-1.5 no-underline',
										(current || asking) && 'bg-sidebar-accent'
									]}
									data-conversation={c.id}
									aria-current={current ? 'page' : undefined}
									title={c.summary ?? label(c)}
									onclick={() => onnavigate?.()}
								>
									<span class="title block truncate text-sm">{label(c)}</span>
									<span class="text-muted-foreground text-xs">
										{#if isLiveCard}<span class="text-destructive font-medium">
												● live{live.snapshot.muted ? ' (muted)' : ''}
											</span>{:else}{dateFormat.format(c.startedAt)}{/if}
									</span>
								</a>
								<!-- A sibling of the link, not inside it: pressing it never opens the
								     conversation. Shown on the selected card and on hover or focus. -->
								{#if asking}
									<div
										class="absolute right-1 bottom-1 flex items-center gap-1"
										role="group"
										aria-label="Delete {label(c)}?"
									>
										<button
											type="button"
											class="bg-destructive hover:bg-destructive/90 focus-visible:ring-ring/50 dark:bg-destructive/60 inline-flex h-6 items-center gap-1 rounded-md px-2 text-xs font-medium text-white outline-none focus-visible:ring-[3px] disabled:opacity-50"
											disabled={deleting === c.id}
											onclick={() => confirmDelete(c, history)}
											onkeydown={(e) => escapeToCancel(e, c)}
										>
											<Trash2Icon class="size-3.5" aria-hidden="true" />
											Delete
										</button>
										<button
											type="button"
											class="text-muted-foreground hover:text-sidebar-foreground hover:bg-sidebar-border focus-visible:ring-ring/50 flex size-6 items-center justify-center rounded-md outline-none focus-visible:ring-[3px] disabled:opacity-50"
											data-cancel-delete={c.id}
											aria-label="Cancel deleting {label(c)}"
											title="Cancel"
											disabled={deleting === c.id}
											onclick={() => cancelDelete(c)}
											onkeydown={(e) => escapeToCancel(e, c)}
										>
											<XIcon class="size-4" aria-hidden="true" />
										</button>
									</div>
								{:else}
									<button
										type="button"
										class={[
											'text-muted-foreground focus-visible:ring-ring/50 absolute right-1 bottom-1 flex size-6 items-center justify-center rounded-md outline-none focus-visible:ring-[3px]',
											isLiveCard
												? 'cursor-not-allowed opacity-0 group-focus-within/card:opacity-50 group-hover/card:opacity-50'
												: 'hover:text-destructive hover:bg-sidebar-border group-focus-within/card:opacity-100 group-hover/card:opacity-100',
											!isLiveCard && !current && 'opacity-0'
										]}
										data-delete={c.id}
										aria-label="Delete {label(c)}"
										aria-disabled={isLiveCard}
										aria-describedby={isLiveCard ? `delete-why-${c.id}` : undefined}
										title={isLiveCard
											? 'Stop the conversation to delete it'
											: 'Delete conversation'}
										onclick={() => askToDelete(c)}
									>
										<Trash2Icon class="size-4" aria-hidden="true" />
									</button>
								{/if}
								{#if isLiveCard}
									<span id="delete-why-{c.id}" class="sr-only">
										Stop the conversation to delete it.
									</span>
								{/if}
							</div>
							{#if failure}
								<p class="text-destructive px-2 pb-1 text-xs" role="alert">{failure}</p>
							{/if}
						</li>
					{/each}
				</ul>
			</section>
		{/each}
	</div>

	<p class="sr-only" role="status">{announcement}</p>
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
