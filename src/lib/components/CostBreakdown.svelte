<script lang="ts">
	import {
		type CostEstimate,
		type TokenCost,
		type VoiceCost,
		formatSeconds,
		formatTokens,
		formatUsdDetail,
		percent,
		PRICES_AS_OF
	} from '#lib/pricing.ts';

	let {
		estimate,
		id,
		label: ariaLabel = 'Estimated cost'
	}: { estimate: CostEstimate; id?: string; label?: string } = $props();

	const asOf = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(
		new Date(`${PRICES_AS_OF}T00:00:00Z`)
	);
	const amount = (usd: number | undefined) =>
		usd === undefined ? 'not priced' : formatUsdDetail(usd);
	const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

	function tokenDetail(t: TokenCost): string {
		const read = `${formatTokens(t.inputTokens)} read${
			t.inputTokens > 0 ? ` (${percent(t.cachedInputTokens, t.inputTokens)}% cached)` : ''
		}`;
		const written = `${formatTokens(t.outputTokens)} written${
			t.reasoningTokens > 0 ? ` (${formatTokens(t.reasoningTokens)} reasoning)` : ''
		}`;
		return [plural(t.requests, 'call', 'calls'), read, written].join(' · ');
	}
	function voiceDetail(v: VoiceCost): string {
		const parts =
			v.source === 'reported'
				? [`${formatSeconds(v.activeSeconds)} active`, `${formatSeconds(v.standbySeconds)} standby`]
				: v.source === 'length'
					? [
							`${formatSeconds(v.activeSeconds)}, the conversation's length: the session reported no usage`
						]
					: ['the session reported no usage'];
		// Only the global totals (#124) sum several sessions into one row.
		if (v.sessions !== undefined) parts.unshift(plural(v.sessions, 'session', 'sessions'));
		if (v.mayBeIncomplete) parts.push('ended early, so the last minute may be missing');
		if (v.modelAssumed) parts.push('model not recorded, priced as the default');
		return parts.join(' · ');
	}
	// Built here: Svelte drops the whitespace at the start of a template block.
	const missing = $derived(
		estimate.reasoningRecorded
			? ''
			: `Reasoning tokens and web searches${
					estimate.tokens.some((t) => t.purpose === 'summary') ? '' : ' and the summary'
				} weren't recorded for conversations from before cost tracking, so they aren't included.`
	);
	const footnote = $derived(
		`An estimate from OpenAI's list prices as of ${asOf}; your OpenAI bill has the real figure.${
			estimate.partial ? " Parts without a price aren't included." : ''
		}`
	);
	const label = { reasoning: 'Reasoning', summary: 'Summary' } as const;
	const reasoning = $derived(estimate.tokens.filter((t) => t.purpose === 'reasoning'));
	const summary = $derived(estimate.tokens.filter((t) => t.purpose === 'summary'));
	const totals = $derived.by(() => {
		const e = estimate;
		if (e.inputTokens === 0 && e.outputTokens === 0) return '';
		const reasoningPart =
			e.reasoningTokens > 0 ? `, ${formatTokens(e.reasoningTokens)} of them reasoning` : '';
		return `Tokens in all: ${formatTokens(e.inputTokens)} read, ${percent(e.cachedInputTokens, e.inputTokens)}% of them cached · ${formatTokens(e.outputTokens)} written${reasoningPart}.`;
	});
</script>

<section
	{id}
	class="cost bg-card text-card-foreground mb-3 rounded-lg border px-4 py-3 text-sm shadow-xs"
	aria-label={ariaLabel}
>
	<table class="w-full border-collapse">
		<tbody>
			{#each estimate.voices as v (v.model)}
				<tr>
					<th scope="row" class="py-1 pr-3 text-left align-top font-medium">
						Voice <span class="text-muted-foreground font-mono text-xs font-normal">{v.model}</span>
						<span class="text-muted-foreground block text-xs font-normal">{voiceDetail(v)}</span>
					</th>
					<td class="py-1 text-right align-top whitespace-nowrap tabular-nums">{amount(v.usd)}</td>
				</tr>
			{/each}
			{#each reasoning as t (`${t.purpose}:${t.model}`)}
				<tr>
					<th scope="row" class="py-1 pr-3 text-left align-top font-medium">
						{label[t.purpose]}
						<span class="text-muted-foreground font-mono text-xs font-normal">{t.model}</span>
						<span class="text-muted-foreground block text-xs font-normal">{tokenDetail(t)}</span>
					</th>
					<td class="py-1 text-right align-top whitespace-nowrap tabular-nums">{amount(t.usd)}</td>
				</tr>
			{/each}
			{#if estimate.webSearchCalls > 0}
				<tr>
					<th scope="row" class="py-1 pr-3 text-left align-top font-medium">
						Web search
						<span class="text-muted-foreground block text-xs font-normal">
							{plural(estimate.webSearchCalls, 'search', 'searches')}
						</span>
					</th>
					<td class="py-1 text-right align-top whitespace-nowrap tabular-nums">
						{formatUsdDetail(estimate.webSearchUsd)}
					</td>
				</tr>
			{/if}
			{#each summary as t (`${t.purpose}:${t.model}`)}
				<tr>
					<th scope="row" class="py-1 pr-3 text-left align-top font-medium">
						{label[t.purpose]}
						<span class="text-muted-foreground font-mono text-xs font-normal">{t.model}</span>
						<span class="text-muted-foreground block text-xs font-normal">{tokenDetail(t)}</span>
					</th>
					<td class="py-1 text-right align-top whitespace-nowrap tabular-nums">{amount(t.usd)}</td>
				</tr>
			{/each}
			{#if missing}
				<tr>
					<td colspan="2" class="text-muted-foreground py-1 text-xs">{missing}</td>
				</tr>
			{/if}
		</tbody>
		<tfoot>
			<tr class="border-t">
				<th scope="row" class="pt-2 pr-3 text-left font-semibold">Estimated total</th>
				<td class="pt-2 text-right font-semibold whitespace-nowrap tabular-nums">
					{formatUsdDetail(estimate.usd)}{estimate.partial ? ' + unpriced' : ''}
				</td>
			</tr>
		</tfoot>
	</table>
	{#if totals}
		<p class="text-muted-foreground mt-2 text-xs">{totals}</p>
	{/if}
	<p class="text-muted-foreground mt-2 text-xs">{footnote}</p>
</section>
