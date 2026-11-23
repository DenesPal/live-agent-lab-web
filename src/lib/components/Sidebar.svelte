<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { conversations } from '#lib/state/conversations.svelte.ts';
	import { live } from '#lib/state/live.svelte.ts';
	import { projects } from '#lib/state/projects.svelte.ts';
	import type { Conversation } from '#lib/store/index.ts';

	let { onnavigate }: { onnavigate?: () => void } = $props();

	const dateFormat = new Intl.DateTimeFormat(undefined, {
		month: 'short',
		day: 'numeric',
		hour: '2-digit',
		minute: '2-digit'
	});

	const label = (c: Conversation) => c.title ?? `Conversation ${dateFormat.format(c.startedAt)}`;
	const liveId = $derived(live.active ? live.snapshot.conversation?.id : undefined);
	const byProject = $derived.by(() => {
		const groups: Record<string, Conversation[]> = {};
		for (const c of conversations.list) (groups[c.projectId] ??= []).push(c);
		return groups;
	});
	const currentProjectId = $derived(page.params.projectId);

	function newConversation(projectId: string) {
		if (live.projectId === projectId) live.reset();
		onnavigate?.();
	}

	async function newProject() {
		const p = await projects.create();
		onnavigate?.();
		await goto(resolve('/p/[projectId]/settings', { projectId: p.id }));
	}
</script>

<nav aria-label="Projects and conversations">
	<div class="projects">
		{#each projects.list as project (project.id)}
			<section>
				<div class="project-row" class:current={currentProjectId === project.id}>
					<a
						class="project-name"
						href={resolve('/p/[projectId]', { projectId: project.id })}
						title="New conversation in {project.name}"
						onclick={() => newConversation(project.id)}
					>
						<span class="folder" aria-hidden="true">▸</span>
						{project.name}
					</a>
					<a
						class="gear"
						href={resolve('/p/[projectId]/memory', { projectId: project.id })}
						title="Project memory"
						aria-label="Memory for {project.name}"
						onclick={() => onnavigate?.()}
					>
						✎
					</a>
					<a
						class="gear"
						href={resolve('/p/[projectId]/settings', { projectId: project.id })}
						title="Project settings"
						aria-label="Settings for {project.name}"
						onclick={() => onnavigate?.()}
					>
						⚙
					</a>
				</div>
				<ul>
					<li>
						<a
							class="new"
							href={resolve('/p/[projectId]', { projectId: project.id })}
							onclick={() => newConversation(project.id)}
						>
							+ New conversation
						</a>
					</li>
					{#each byProject[project.id] ?? [] as c (c.id)}
						{@const href =
							c.id === liveId
								? resolve('/p/[projectId]', { projectId: project.id })
								: resolve('/c/[id]', { id: c.id })}
						<li>
							<a
								{href}
								class:current={page.params.id === c.id}
								title={c.summary ?? label(c)}
								onclick={() => onnavigate?.()}
							>
								<span class="title">{label(c)}</span>
								<span class="meta">
									{#if c.id === liveId}<span class="live-dot">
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

	<button type="button" class="add-project" onclick={newProject}>+ New project</button>
	<a class="settings" href={resolve('/settings')} onclick={() => onnavigate?.()}>Settings</a>
</nav>

<style>
	nav {
		display: flex;
		flex-direction: column;
		height: 100%;
		padding: 0.75rem;
		gap: 0.5rem;
	}
	a {
		color: inherit;
		text-decoration: none;
		border-radius: var(--radius);
	}
	.projects {
		flex: 1;
		overflow-y: auto;
	}
	section {
		margin-bottom: 0.75rem;
	}
	.project-row {
		display: flex;
		align-items: center;
		border-radius: var(--radius);
	}
	.project-row.current {
		background: var(--bg-soft);
	}
	.project-name {
		flex: 1;
		padding: 0.4rem 0.5rem;
		font-weight: 600;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.folder {
		color: var(--fg-muted);
		font-size: 0.8rem;
	}
	.gear {
		padding: 0.3rem 0.5rem;
		color: var(--fg-muted);
	}
	.gear:hover {
		color: var(--fg);
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0 0 0 0.75rem;
	}
	li a {
		display: block;
		padding: 0.35rem 0.6rem;
	}
	li a:hover,
	li a.current {
		background: var(--bg-soft);
	}
	.new {
		color: var(--accent);
		font-size: 0.9rem;
	}
	.title {
		display: block;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.meta {
		font-size: 0.78rem;
		color: var(--fg-muted);
	}
	.live-dot {
		color: var(--danger);
	}
	.add-project {
		text-align: left;
		background: transparent;
	}
	.settings {
		padding: 0.5rem 0.75rem;
	}
	.settings:hover {
		background: var(--bg-soft);
	}
</style>
