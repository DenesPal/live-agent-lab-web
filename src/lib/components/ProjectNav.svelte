<script lang="ts">
	// The project's header on every screen of it: its name over a tab strip
	// that switches between the conversation, memory and settings (#76).
	import { resolve } from '$app/paths';
	import AudioLinesIcon from '@lucide/svelte/icons/audio-lines';
	import NotebookPenIcon from '@lucide/svelte/icons/notebook-pen';
	import SettingsIcon from '@lucide/svelte/icons/settings';

	export type ProjectTab = 'conversation' | 'memory' | 'settings';

	let {
		projectId,
		name,
		current,
		live = false
	}: {
		projectId: string;
		name?: string;
		/** The tab of the screen on show; none on a past conversation. */
		current?: ProjectTab;
		/** This project's conversation is running: marks the Conversation tab. */
		live?: boolean;
	} = $props();

	const tabs = $derived([
		{
			id: 'conversation',
			label: 'Conversation',
			href: resolve('/p/[projectId]', { projectId }),
			icon: AudioLinesIcon
		},
		{
			id: 'memory',
			label: 'Memory',
			href: resolve('/p/[projectId]/memory', { projectId }),
			icon: NotebookPenIcon
		},
		{
			id: 'settings',
			label: 'Settings',
			href: resolve('/p/[projectId]/settings', { projectId }),
			icon: SettingsIcon
		}
	] as const);
</script>

<div class="mb-3">
	<p class="truncate text-sm font-semibold">{name ?? ''}</p>
	<nav aria-label="Project" class="mt-1 flex border-b">
		{#each tabs as tab (tab.id)}
			{@const active = current === tab.id}
			<a
				href={tab.href}
				aria-current={active ? 'page' : undefined}
				class={[
					'-mb-px flex items-center gap-1.5 border-b-2 px-2.5 py-2 text-sm font-medium no-underline transition-colors min-[400px]:px-3',
					active
						? 'border-primary text-foreground'
						: 'text-muted-foreground hover:text-foreground hover:border-border border-transparent'
				]}
			>
				<tab.icon class="size-4" aria-hidden="true" />
				{tab.label}
				{#if tab.id === 'conversation' && live}
					<span class="bg-destructive size-1.5 animate-pulse rounded-full"></span>
					<span class="sr-only">(live)</span>
				{/if}
			</a>
		{/each}
	</nav>
</div>
