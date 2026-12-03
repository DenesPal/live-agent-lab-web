<script lang="ts">
	import type { IssueCard, IssueDraft, ToolCall } from '#lib/store/index.ts';
	import ArrowDownIcon from '@lucide/svelte/icons/arrow-down';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import FileTextIcon from '@lucide/svelte/icons/file-text';
	import LoaderCircleIcon from '@lucide/svelte/icons/loader-circle';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import { untrack } from 'svelte';
	import { formatSize, kindLabel } from '#lib/files.ts';
	import { delegationTimelines, type DelegationTimeline } from '#lib/conversation/timeline.ts';
	import { DELEGATION_NAME } from '#lib/tools/delegation-mark.ts';
	import { REASONING_REPLY_NAME, replyText } from '#lib/tools/reasoning-reply.ts';
	import { readInput, USER_INPUT_NAME, type SentInput } from '#lib/tools/user-input.ts';
	import { linkSources } from '#lib/tools/web-search.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import DelegationTimelineView from './DelegationTimeline.svelte';
	import DraftCard from './DraftCard.svelte';
	import GithubIssueCard from './GithubIssueCard.svelte';
	import IssueBody from './IssueBody.svelte';
	import Stamp from './Stamp.svelte';

	/**
	 * The work of a conversation (#107): issue and draft cards, tool calls and the reasoning
	 * model's answers, in order. Speech never moves it. It scrolls only when a new item arrives
	 * and the reader is at the latest one; a reader who scrolled away stays put and gets a
	 * "new" button instead. Each item shows when it started (#157), from the conversation's start
	 * time, and a delegation's steps open under its answer.
	 */
	let {
		toolCalls = [],
		drafts = [],
		issueCards = [],
		live = false,
		startedAt
	}: {
		toolCalls?: readonly ToolCall[];
		drafts?: readonly IssueDraft[];
		issueCards?: readonly IssueCard[];
		live?: boolean;
		/** When the conversation started, in epoch milliseconds: the base of every time shown. */
		startedAt?: number;
	} = $props();

	type Entry =
		| { kind: 'tool'; key: string; at: number; call: ToolCall; timeline?: DelegationTimeline }
		| { kind: 'reply'; key: string; at: number; text: string; timeline?: DelegationTimeline }
		| { kind: 'sent'; key: string; at: number; input: SentInput; label: string }
		| { kind: 'draft'; key: string; at: number; draft: IssueDraft }
		| { kind: 'issue'; key: string; at: number; card: IssueCard };

	const order: Record<Entry['kind'], number> = { sent: -1, reply: 0, tool: 1, draft: 2, issue: 3 };

	/** The timeline of each delegation, by the call it is shown under. */
	const timelines = $derived(delegationTimelines(toolCalls));

	/** How long a call took, once it ended later than it started (#157); an instant line has none. */
	const took = (c: ToolCall) =>
		c.endMs !== undefined && c.endMs > c.startMs ? c.endMs - c.startMs : undefined;

	const entries = $derived(
		[
			...toolCalls.flatMap((c): Entry[] => {
				// A delegation's mark is a timing, not work: it shows in the timeline.
				if (c.name === DELEGATION_NAME) return [];
				if (c.name === USER_INPUT_NAME) {
					// What the user typed or pasted (#117).
					const input = readInput(c.args);
					return input
						? [{ kind: 'sent', key: `t${c.callId}`, at: c.startMs, input, label: c.label }]
						: [];
				}
				const timeline = timelines.get(c.callId);
				if (c.name !== REASONING_REPLY_NAME) {
					return [{ kind: 'tool', key: `t${c.callId}`, at: c.startMs, call: c, timeline }];
				}
				const text = replyText(c.result);
				return text ? [{ kind: 'reply', key: `t${c.callId}`, at: c.startMs, text, timeline }] : [];
			}),
			...drafts.map((d): Entry => ({ kind: 'draft', key: `d${d.id}`, at: d.atMs, draft: d })),
			...issueCards.map((c): Entry => ({ kind: 'issue', key: `i${c.id}`, at: c.atMs, card: c }))
		].sort((a, b) => a.at - b.at || order[a.kind] - order[b.kind])
	);

	let container: HTMLElement | undefined = $state();
	/** Items that arrived while the reader was away from the latest one. */
	let unseen = $state(0);
	let firstUnseen: string | undefined;
	/** Said to screen readers when something arrives. */
	let announcement = $state('');
	/** The keys shown at the last change; undefined before the first one. */
	let seen: string[] | undefined;
	/** Pixels kept above an item that is scrolled to its top. */
	const TOP_GAP_PX = 8;

	const itemEl = (key: string) =>
		container
			? ([...container.children] as HTMLElement[]).find((el) => el.dataset.entry === key)
			: undefined;

	/** Whether any part of the item shows in the panel. */
	function visible(key: string): boolean {
		const el = itemEl(key);
		if (!el || !container) return false;
		const box = container.getBoundingClientRect();
		const item = el.getBoundingClientRect();
		return item.bottom > box.top && item.top < box.bottom;
	}

	/** Scrolls to the item and what follows it: its top when that doesn't fit, else the end. */
	function reveal(key: string) {
		const el = itemEl(key);
		if (!container || !el) return;
		const top = el.getBoundingClientRect().top - container.getBoundingClientRect().top;
		const start = container.scrollTop + top;
		container.scrollTop =
			container.scrollHeight - start <= container.clientHeight
				? container.scrollHeight
				: start - TOP_GAP_PX;
	}

	/** How far below the view the end of the previous items may be and still count as at the end. */
	const FOLLOW_SLACK_PX = 32;

	/** Screen-reader text for what just arrived: the panel is not a live region (replies are long). */
	function describe(key: string): string {
		const entry = entries.find((e) => e.key === key);
		if (!entry) return 'New item';
		if (entry.kind === 'reply') return 'Reasoning model answered';
		if (entry.kind === 'sent') return entry.label;
		if (entry.kind === 'draft') return `Issue draft: ${entry.draft.title}`;
		if (entry.kind === 'issue') return `GitHub issue ${entry.card.repo}#${entry.card.number}`;
		return entry.call.label;
	}

	function changed(keys: string[]) {
		const previous = seen;
		seen = keys;
		if (!container) return;
		const known = new Set(previous);
		// Nothing carried over: a different conversation (the page is reused), or a reset.
		const replaced =
			previous !== undefined && previous.length > 0 && !keys.some((k) => known.has(k));
		if (!previous || replaced) {
			clearUnseen();
			announcement = '';
			// Opened on a conversation in progress: show where it is. A past one opens at the top.
			container.scrollTop = live && keys.length > 0 ? container.scrollHeight : 0;
			return;
		}
		const fresh = keys.filter((k) => !known.has(k));
		if (fresh.length === 0) return;
		announcement = fresh.length === 1 ? describe(fresh[0]) : `${fresh.length} new items`;
		// Follow only a reader who is at the end of what was there before the new items: one still
		// reading a tall card above them stays where they are.
		const first = itemEl(fresh[0]);
		const below = first
			? first.getBoundingClientRect().top - container.getBoundingClientRect().bottom
			: Infinity;
		// What the user just sent is always brought into view: they expect to see it go.
		const sentNow = fresh.find((k) => entries.find((e) => e.key === k)?.kind === 'sent');
		if (sentNow !== undefined && below > FOLLOW_SLACK_PX) {
			reveal(sentNow);
			const rest = fresh.length - 1;
			if (rest > 0) {
				unseen += rest;
				firstUnseen ??= fresh.find((k) => k !== sentNow);
			}
			return;
		}
		if (previous.length === 0 || below <= FOLLOW_SLACK_PX) {
			reveal(fresh[0]);
		} else {
			unseen += fresh.length;
			firstUnseen ??= fresh[0];
		}
	}

	$effect(() => {
		const keys = entries.map((e) => e.key);
		if (!container) return;
		untrack(() => changed(keys));
	});

	function onScroll() {
		const last = seen?.at(-1);
		if (unseen > 0 && last !== undefined && visible(last)) clearUnseen();
	}

	function clearUnseen() {
		unseen = 0;
		firstUnseen = undefined;
	}

	function showNew() {
		if (firstUnseen !== undefined) reveal(firstUnseen);
		clearUnseen();
		container?.focus({ preventScroll: true });
	}

	/** Between source links; an expression, so the spaces survive whitespace trimming. */
	const SEPARATOR = ' · ';
	const statusText: Record<ToolCall['status'], string> = {
		running: 'Running',
		done: 'Done',
		error: 'Failed'
	};
</script>

<div class="relative flex min-h-24 flex-1 flex-col">
	<!-- A scrolling region must be reachable with Tab so keyboard users can scroll it. -->
	<!-- `relative` makes the region the containing block of the absolutely positioned screen-reader
		text (`sr-only`) inside it. Without it that text escapes the region's clipping and stretches
		the page's scroll area (#114). -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div
		role="region"
		aria-label="Work"
		class="focus-visible:ring-ring/50 relative flex-1 overflow-y-auto rounded-md py-2 outline-none focus-visible:ring-[3px]"
		bind:this={container}
		tabindex="0"
		onscroll={onScroll}
	>
		{#each entries as entry (entry.key)}
			<div data-entry={entry.key}>
				{#if entry.kind === 'draft'}
					<DraftCard draft={entry.draft} {startedAt} />
				{:else if entry.kind === 'issue'}
					<GithubIssueCard card={entry.card} {startedAt} />
				{:else if entry.kind === 'sent'}
					<article
						class="sent bg-muted/60 mb-4 ml-auto max-w-160 rounded-lg border px-4 py-3"
						aria-label={entry.label}
					>
						<header class="mb-1 flex items-baseline justify-between gap-2">
							<h3 class="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
								You sent
							</h3>
							<Stamp {startedAt} ms={entry.at} />
						</header>
						{#if entry.input.text}
							<!-- Plain text, as typed: logs and code keep their line breaks. -->
							<p class="text-sm break-words whitespace-pre-wrap">{entry.input.text}</p>
						{/if}
						{#if entry.input.images.length > 0}
							<ul class="mt-2 flex flex-wrap gap-2">
								{#each entry.input.images as image, i (i)}
									<li>
										<img
											src={image.thumb}
											alt={image.name}
											class="max-h-28 max-w-48 rounded-md border"
										/>
									</li>
								{/each}
							</ul>
						{/if}
						{#if entry.input.files.length > 0}
							<ul class="mt-2 flex flex-wrap gap-2" aria-label="Files sent">
								{#each entry.input.files as file, i (i)}
									<li
										class="bg-background flex max-w-56 items-center gap-2 rounded-md border px-2.5 py-1.5"
									>
										<FileTextIcon
											class="text-muted-foreground size-4 shrink-0"
											aria-hidden="true"
										/>
										<span class="min-w-0 text-sm">
											<span class="block truncate font-medium" title={file.name}>{file.name}</span>
											<span class="text-muted-foreground block text-xs">
												{kindLabel(file.kind)} · {formatSize(file.size)}
											</span>
										</span>
									</li>
								{/each}
							</ul>
						{/if}
					</article>
				{:else if entry.kind === 'reply'}
					<article
						class="reply bg-card text-card-foreground mb-4 max-w-184 rounded-lg border px-4 py-3 shadow-xs"
						aria-label="Reasoning model's answer"
					>
						<header class="mb-1 flex items-baseline justify-between gap-2">
							<h3 class="text-primary text-xs font-semibold tracking-wide uppercase">
								Reasoning model
							</h3>
							<Stamp {startedAt} ms={entry.at} />
						</header>
						<IssueBody markdown={entry.text} />
						{#if entry.timeline}
							<DelegationTimelineView timeline={entry.timeline} />
						{/if}
					</article>
				{:else}
					<!-- Web pages a search used or an answer cites, as links (OpenAI asks for clickable citations). -->
					{@const call = entry.call}
					{@const links = call.kind === 'builtin' ? linkSources(call.result) : []}
					<p
						class={[
							'activity mb-3 flex max-w-184 flex-wrap items-baseline gap-x-1.5 border-l-2 pl-2.5 text-sm',
							call.status,
							call.status === 'error'
								? 'border-destructive text-destructive'
								: 'text-muted-foreground'
						]}
					>
						<span class="self-center" aria-hidden="true">
							{#if call.status === 'running'}
								<LoaderCircleIcon class="size-3.5 animate-spin motion-reduce:animate-none" />
							{:else if call.status === 'error'}
								<TriangleAlertIcon class="size-3.5" />
							{:else}
								<CircleCheckIcon class="size-3.5" />
							{/if}
						</span>
						<span class="sr-only">{statusText[call.status]}:</span>
						<span>
							{#if call.status === 'error'}
								{call.label.replace(/…$/, '')}: {call.error ?? 'failed'}
							{:else}
								{call.label}{#if links.length > 0}:{/if}
							{/if}
							{#each links as source, i (source.url)}
								{#if i > 0}{SEPARATOR}{/if}
								<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- external web page -->
								<a href={source.url} target="_blank" rel="noopener noreferrer" title={source.url}>
									{source.label}
								</a>
							{/each}
						</span>
						{#if call.kind !== 'builtin'}
							<code class="text-muted-foreground/80 font-mono text-xs">{call.name}</code>
						{/if}
						<Stamp {startedAt} ms={entry.at} tookMs={took(call)} class="ml-auto" />
					</p>
					{#if entry.timeline}
						<div class="mb-3 max-w-184 pl-3">
							<DelegationTimelineView timeline={entry.timeline} />
						</div>
					{/if}
				{/if}
			</div>
		{:else}
			<p class="empty text-muted-foreground text-sm">
				{#if live}
					Cards, tool calls, answers and what you type or paste show up here.
				{:else}
					No tool calls, cards or answers in this conversation.
				{/if}
			</p>
		{/each}
	</div>
	<p class="sr-only" role="status">{announcement}</p>
	{#if unseen > 0}
		<Button
			variant="outline"
			size="sm"
			class="absolute right-3 bottom-3 rounded-full shadow-md"
			aria-label="Show {unseen} new {unseen === 1 ? 'item' : 'items'}"
			onclick={showNew}
		>
			<ArrowDownIcon aria-hidden="true" />
			{unseen} new
		</Button>
	{/if}
</div>
