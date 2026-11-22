<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { conversations } from '#lib/state/conversations.svelte.ts';
	import { live } from '#lib/state/live.svelte.ts';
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

	function newConversation() {
		live.reset();
		onnavigate?.();
	}
</script>

<nav aria-label="Conversations">
	<a class="new" href={resolve('/')} onclick={newConversation}>+ New conversation</a>

	<ul>
		{#each conversations.list as c (c.id)}
			{@const href = c.id === liveId ? resolve('/') : resolve('/c/[id]', { id: c.id })}
			<li>
				<a
					{href}
					class:current={page.params.id === c.id}
					title={c.summary ?? label(c)}
					onclick={() => onnavigate?.()}
				>
					<span class="title">{label(c)}</span>
					<span class="meta">
						{#if c.id === liveId}<span class="live-dot">● live</span>{:else}{dateFormat.format(
								c.startedAt
							)}{/if}
					</span>
				</a>
			</li>
		{:else}
			{#if conversations.loaded}
				<li class="empty">No conversations yet.</li>
			{/if}
		{/each}
	</ul>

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
	.new {
		display: block;
		padding: 0.5rem 0.75rem;
		border: 1px solid var(--border);
		background: var(--bg);
		font-weight: 600;
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		flex: 1;
		overflow-y: auto;
	}
	li a {
		display: block;
		padding: 0.45rem 0.75rem;
	}
	li a:hover,
	li a.current {
		background: var(--bg-soft);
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
	.empty {
		padding: 0.5rem 0.75rem;
		color: var(--fg-muted);
	}
	.settings {
		padding: 0.5rem 0.75rem;
	}
	.settings:hover {
		background: var(--bg-soft);
	}
</style>
