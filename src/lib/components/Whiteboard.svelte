<script lang="ts">
	import { onMount } from 'svelte';
	import { errorText, renderMermaid, type DiagramTheme } from '#lib/whiteboard/mermaid.ts';

	/**
	 * The whiteboard (#136): one Mermaid diagram, drawn in the browser. A new `source` replaces the
	 * drawing. While a new one is being drawn the old one stays; if the draw fails, the old one
	 * stays too and the reason is shown.
	 */
	let { source }: { source: string } = $props();

	const query =
		typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : undefined;
	let theme = $state<DiagramTheme>(query?.matches ? 'dark' : 'light');
	let svg = $state('');
	let error = $state('');
	let drawing = $state(true);
	/** Only the newest draw may update the board. */
	let latest = 0;

	onMount(() => {
		if (!query) return;
		const sync = () => (theme = query.matches ? 'dark' : 'light');
		query.addEventListener('change', sync);
		return () => query.removeEventListener('change', sync);
	});

	$effect(() => {
		const wanted = { source, theme };
		const run = ++latest;
		drawing = true;
		renderMermaid(wanted.source, wanted.theme).then(
			(drawn) => {
				if (run !== latest) return;
				svg = drawn;
				error = '';
				drawing = false;
			},
			(e: unknown) => {
				if (run !== latest) return;
				error = errorText(e) || 'The diagram could not be drawn.';
				drawing = false;
			}
		);
	});
</script>

<!-- The panel scrolls; nothing in it shrinks to fit. A card squeezed to the room left scales the diagram
	down to a speck, and rescales it every time the transcript strip below changes height. -->
<!-- A scrolling region must be reachable with Tab so keyboard users can scroll it. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
	role="region"
	aria-label="Whiteboard"
	tabindex="0"
	class="focus-visible:ring-ring/50 flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto rounded-md py-2 outline-none focus-visible:ring-[3px]"
	aria-busy={drawing}
>
	{#if error}
		<p
			class="error border-destructive shrink-0 text-destructive border-l-2 pl-2.5 text-sm"
			role="alert"
		>
			Couldn't draw the diagram: {error}
		</p>
	{/if}
	{#if svg}
		<div
			class="diagram bg-card flex shrink-0 overflow-auto rounded-lg border p-4 [&>svg]:mx-auto [&>svg]:shrink-0"
		>
			<!-- eslint-disable-next-line svelte/no-at-html-tags -- the SVG comes from Mermaid at securityLevel "strict", which sanitises the model's text (#lib/whiteboard/mermaid.ts) -->
			{@html svg}
		</div>
	{:else if drawing}
		<p class="text-muted-foreground text-sm" role="status">Drawing the diagram…</p>
	{/if}
	<!-- The text of the diagram, for screen readers and for copying. -->
	<details class="shrink-0 text-sm">
		<summary class="text-muted-foreground cursor-pointer">Mermaid source</summary>
		<pre
			class="bg-muted mt-2 max-h-64 overflow-auto rounded-md p-3 text-xs break-words whitespace-pre-wrap">{source}</pre>
	</details>
</div>
