<script lang="ts">
	/**
	 * The drag handle on the sidebar's right edge (#170), also a keyboard-operable separator:
	 * Left and Right change the width (Shift for bigger steps), Home and End go to the limits and a
	 * double click goes back to the default width. `onresize` gets every width as it changes;
	 * `oncommit` fires once a change is over, which is when it is worth remembering.
	 */
	import { SIDEBAR_WIDTH_DEFAULT, SIDEBAR_WIDTH_MIN } from '#lib/store/index.ts';

	let {
		width,
		max,
		onresize,
		oncommit
	}: {
		width: number;
		/** The widest the sidebar may be now: the window can be narrower than the usual maximum. */
		max: number;
		onresize: (width: number) => void;
		oncommit: () => void;
	} = $props();

	const STEP = 16;
	const BIG_STEP = 64;

	let drag: { startX: number; startWidth: number } | undefined = $state();

	function down(e: PointerEvent) {
		// Primary button or touch only; keeps the text under the pointer from being selected.
		if (e.button !== 0) return;
		e.preventDefault();
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		drag = { startX: e.clientX, startWidth: width };
	}
	function move(e: PointerEvent) {
		if (drag) onresize(Math.min(max, drag.startWidth + e.clientX - drag.startX));
	}
	function end() {
		if (!drag) return;
		drag = undefined;
		oncommit();
	}
	function key(e: KeyboardEvent) {
		const step = e.shiftKey ? BIG_STEP : STEP;
		let next: number;
		if (e.key === 'ArrowLeft') next = width - step;
		else if (e.key === 'ArrowRight') next = width + step;
		else if (e.key === 'Home') next = SIDEBAR_WIDTH_MIN;
		else if (e.key === 'End') next = max;
		else return;
		e.preventDefault();
		onresize(Math.min(max, next));
		oncommit();
	}
	function reset() {
		onresize(Math.min(max, SIDEBAR_WIDTH_DEFAULT));
		oncommit();
	}
</script>

<!-- A focusable `separator` is a widget in ARIA (the window splitter pattern), which Svelte's a11y
     checks don't know. -->
<!-- A 12px strip straddling the border, so it is easy to hit; the line shows on hover, focus and drag. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
	role="separator"
	aria-orientation="vertical"
	aria-label="Sidebar width"
	aria-valuemin={SIDEBAR_WIDTH_MIN}
	aria-valuemax={max}
	aria-valuenow={width}
	aria-valuetext="{width} pixels"
	tabindex="0"
	title="Drag to resize the sidebar, double-click to reset"
	class={[
		'group/resizer absolute inset-y-0 -right-1.5 z-20 flex w-3 cursor-col-resize touch-none justify-center outline-none'
	]}
	onpointerdown={down}
	onpointermove={move}
	onpointerup={end}
	onpointercancel={end}
	onlostpointercapture={end}
	onkeydown={key}
	ondblclick={reset}
>
	<span
		class={[
			'group-hover/resizer:bg-ring group-focus-visible/resizer:bg-ring h-full w-0.5 transition-colors motion-reduce:transition-none',
			drag ? 'bg-ring' : 'bg-transparent'
		]}
	></span>
</div>
