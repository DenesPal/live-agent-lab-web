<script lang="ts">
	import { onMount } from 'svelte';
	import { errorText, renderMermaid, type DiagramTheme } from '#lib/whiteboard/mermaid.ts';
	import { renderSvg } from '#lib/whiteboard/svg.ts';

	/**
	 * The whiteboard (#136, #145): one drawing, either Mermaid source (`kind` "mermaid") or an SVG
	 * (`kind` "svg"), drawn in the browser. A new `source` replaces the drawing. While a new one is
	 * being drawn the old one stays; if the draw fails, the old one stays too and the reason is shown.
	 */
	let { source, kind = 'mermaid' }: { source: string; kind?: 'mermaid' | 'svg' } = $props();
	const isSvg = $derived(kind === 'svg');

	const query =
		typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : undefined;
	let theme = $state<DiagramTheme>(query?.matches ? 'dark' : 'light');
	/** The SVG on the board and what kind of drawing it is: the look follows the drawing, not a request still pending. */
	let shown = $state<{ svg: string; kind: 'mermaid' | 'svg' }>({ svg: '', kind: 'mermaid' });
	const svg = $derived(shown.svg);
	const shownSvg = $derived(shown.kind === 'svg');
	let error = $state('');
	let drawing = $state(true);
	/** The SVG as an image source. */
	const imageUrl = (markup: string) =>
		`data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
	/** The natural size `sanitizeSvg` put on the SVG (an image needs it to be sized). */
	function size(markup: string): { width?: number; height?: number } {
		const width = /<svg[^>]*\swidth="(\d+)"/.exec(markup)?.[1];
		const height = /<svg[^>]*\sheight="(\d+)"/.exec(markup)?.[1];
		return {
			width: width ? Number(width) : undefined,
			height: height ? Number(height) : undefined
		};
	}
	/** Only the newest draw may update the board. */
	let latest = 0;

	onMount(() => {
		if (!query) return;
		const sync = () => (theme = query.matches ? 'dark' : 'light');
		query.addEventListener('change', sync);
		return () => query.removeEventListener('change', sync);
	});

	$effect(() => {
		const wanted = { source, kind };
		// Only a diagram follows the theme; reading it here would redraw a drawing for nothing.
		const draw =
			wanted.kind === 'svg'
				? Promise.resolve().then(() => renderSvg(wanted.source))
				: renderMermaid(wanted.source, theme);
		const run = ++latest;
		drawing = true;
		draw.then(
			(drawn) => {
				if (run !== latest) return;
				shown = { svg: drawn, kind: wanted.kind };
				error = '';
				drawing = false;
			},
			(e: unknown) => {
				if (run !== latest) return;
				error = errorText(e) || `The ${isSvg ? 'drawing' : 'diagram'} could not be drawn.`;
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
			Couldn't draw the {isSvg ? 'drawing' : 'diagram'}: {error}
		</p>
	{/if}
	{#if svg}
		<!-- An image, not inline HTML: the browser draws it without running scripts, loading anything
			or letting it touch the page, whatever the SVG holds. The text is in the source below. -->
		<!-- A drawing is written for a white page (dark strokes, no background), so it gets one in both themes. -->
		<div
			class={[
				'diagram flex shrink-0 overflow-auto rounded-lg border p-4',
				shownSvg ? 'bg-white' : 'bg-card'
			]}
		>
			<img
				src={imageUrl(svg)}
				alt={shownSvg
					? 'Drawing on the whiteboard. Its SVG source is listed below.'
					: 'Diagram drawn on the whiteboard. Its Mermaid source is listed below.'}
				width={size(svg).width}
				height={size(svg).height}
				class={[
					'mx-auto shrink-0',
					// A drawing scales down to a narrow screen (its text is sized for that); a diagram
					// keeps its natural size and scrolls.
					shownSvg ? 'h-auto max-w-full' : 'max-w-none'
				]}
			/>
		</div>
	{:else if drawing}
		<p class="text-muted-foreground text-sm" role="status">
			Drawing the {isSvg ? 'picture' : 'diagram'}…
		</p>
	{/if}
	<!-- The text of the drawing, for screen readers and for copying. -->
	<details class="shrink-0 text-sm">
		<summary class="text-muted-foreground cursor-pointer">
			{isSvg ? 'SVG' : 'Mermaid'} source
		</summary>
		<pre
			class="bg-muted mt-2 max-h-64 overflow-auto rounded-md p-3 text-xs break-words whitespace-pre-wrap">{source}</pre>
	</details>
</div>
