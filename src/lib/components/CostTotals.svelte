<script lang="ts">
	// The global cost counter at the bottom of the OpenAI card in Settings (#124):
	// a summary that opens the same breakdown a conversation has, with a Reset
	// whose confirm sits above its Cancel, so a double click can't confirm it.
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import RotateCcwIcon from '@lucide/svelte/icons/rotate-ccw';
	import { tick } from 'svelte';
	import CostBreakdown from '#lib/components/CostBreakdown.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { costLabel, estimateTotals } from '#lib/pricing.ts';
	import type { UsageTotals } from '#lib/store/index.ts';

	let {
		totals,
		onreset,
		error = undefined
	}: {
		totals: UsageTotals;
		/** Empties the totals; rejects when it fails. */
		onreset: () => Promise<void>;
		/** The totals could not be read. */
		error?: string;
	} = $props();

	const estimate = $derived(estimateTotals(totals));
	const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
	const since = $derived(totals.since ? `since ${date.format(totals.since)}` : '');
	const count = $derived(
		totals.conversations === 0
			? ''
			: `${totals.conversations} ${totals.conversations === 1 ? 'conversation' : 'conversations'}`
	);
	const subtitle = $derived(
		estimate ? [since, count].filter(Boolean).join(' · ') : 'Nothing counted yet'
	);

	let open = $state(false);
	let confirming = $state(false);
	let resetting = $state(false);
	let failure = $state('');
	/** Read out once the counters are reset: the button that had focus is gone by then. */
	let announcement = $state('');
	let heading: HTMLHeadingElement | undefined = $state();
	let trigger = $state<HTMLButtonElement | null>(null);
	let cancel = $state<HTMLButtonElement | null>(null);

	async function ask() {
		failure = '';
		confirming = true;
		await tick();
		// The safe button is under the pointer, where the trigger was: a second click backs out.
		cancel?.focus();
	}

	async function back() {
		if (resetting) return;
		confirming = false;
		await tick();
		trigger?.focus();
	}

	async function reset() {
		if (resetting) return;
		resetting = true;
		try {
			await onreset();
			confirming = false;
			open = false;
			announcement = 'Counters reset.';
			await tick();
			heading?.focus();
		} catch (e) {
			failure = `Could not reset: ${e instanceof Error ? e.message : String(e)}`;
			confirming = false;
			await tick();
			trigger?.focus();
		} finally {
			resetting = false;
		}
	}

	function escape(e: KeyboardEvent) {
		if (e.key !== 'Escape') return;
		e.stopPropagation();
		void back();
	}
</script>

<div class="grid gap-3 border-t pt-4" data-testid="usage-totals">
	<div class="flex items-start justify-between gap-3">
		<div class="grid gap-0.5">
			<h3 bind:this={heading} tabindex="-1" class="text-sm font-medium outline-none">
				Spent so far
			</h3>
			<small class="text-muted-foreground">{subtitle}</small>
		</div>
		{#if estimate}
			<button
				type="button"
				class="hover:bg-accent focus-visible:ring-ring/50 -my-1 -mr-2 inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-sm font-medium tabular-nums outline-none focus-visible:ring-[3px]"
				aria-expanded={open}
				aria-controls="usage-totals-breakdown"
				title="Estimated cost of all conversations; show the breakdown"
				onclick={() => (open = !open)}
			>
				<span class="sr-only">Estimated total:</span>
				{costLabel(estimate)}
				<ChevronDownIcon
					class={['size-4 transition-transform', open && 'rotate-180']}
					aria-hidden="true"
				/>
			</button>
		{/if}
	</div>
	<p class="sr-only" role="status">{announcement}</p>
	{#if error}
		<p class="text-destructive text-xs" role="alert">Could not read the totals: {error}</p>
	{/if}
	{#if failure}
		<p class="text-destructive text-xs" role="alert">{failure}</p>
	{/if}
	{#if estimate && open}
		<div id="usage-totals-breakdown">
			<CostBreakdown {estimate} label="Estimated cost of all conversations" />
			<p class="text-muted-foreground mb-3 text-xs">
				A conversation is added when it ends. Deleting one doesn't take it off.
			</p>
			<!-- The confirm opens upwards over the trigger, so its Cancel lands exactly where the
			     Reset button was and a double click ends up on Cancel. -->
			<div class="relative h-8 w-fit">
				<Button
					bind:ref={trigger}
					variant="outline"
					size="sm"
					aria-hidden={confirming ? 'true' : undefined}
					tabindex={confirming ? -1 : undefined}
					onclick={ask}
				>
					<RotateCcwIcon aria-hidden="true" />
					Reset counters
				</Button>
				{#if confirming}
					<div
						class="bg-popover text-popover-foreground absolute -bottom-2 -left-2 z-10 grid w-44 gap-2 rounded-lg border p-2 shadow-md"
						role="group"
						aria-label="Reset the counters?"
					>
						<p class="px-1 text-sm font-medium">Reset the counters?</p>
						<Button
							variant="destructive"
							size="sm"
							disabled={resetting}
							onclick={reset}
							onkeydown={escape}
						>
							<RotateCcwIcon aria-hidden="true" />
							Reset
						</Button>
						<Button
							bind:ref={cancel}
							variant="outline"
							size="sm"
							disabled={resetting}
							onclick={back}
							onkeydown={escape}
						>
							Cancel
						</Button>
					</div>
				{/if}
			</div>
		</div>
	{/if}
</div>
