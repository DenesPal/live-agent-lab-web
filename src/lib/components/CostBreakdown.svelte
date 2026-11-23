<script lang="ts">
	import {
		type CostEstimate,
		type TokenCost,
		formatSeconds,
		formatTokens,
		formatUsdDetail,
		percent,
		PRICES_AS_OF
	} from '#lib/pricing.ts';

	let { estimate, id }: { estimate: CostEstimate; id?: string } = $props();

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
	const label = { reasoning: 'Reasoning', summary: 'Summary' } as const;
	const reasoning = $derived(estimate.tokens.filter((t) => t.purpose === 'reasoning'));
	const summary = $derived(estimate.tokens.filter((t) => t.purpose === 'summary'));
	const anyTokens = $derived(estimate.inputTokens > 0 || estimate.outputTokens > 0);
</script>

<section
	{id}
	class="cost bg-card text-card-foreground mb-3 rounded-lg border px-4 py-3 text-sm shadow-xs"
	aria-label="Estimated cost"
>
	<table class="w-full border-collapse">
		<tbody>
			{#if estimate.voice}
				{@const v = estimate.voice}
				<tr>
					<th scope="row" class="py-1 pr-3 text-left align-top font-medium">
						Voice <span class="text-muted-foreground font-mono text-xs font-normal">{v.model}</span>
						<span class="text-muted-foreground block text-xs font-normal">
							{formatSeconds(v.activeSeconds)} active · {formatSeconds(v.standbySeconds)} standby{#if v.modelAssumed}
								· model not recorded, priced as the default{/if}
						</span>
					</th>
					<td class="py-1 text-right align-top whitespace-nowrap tabular-nums">{amount(v.usd)}</td>
				</tr>
			{/if}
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
			{#if !estimate.tokensRecorded}
				<tr>
					<td colspan="2" class="text-muted-foreground py-1 text-xs">
						Reasoning and summary tokens weren't recorded for conversations from before cost
						tracking, so they aren't included.
					</td>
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
	{#if anyTokens}
		<p class="text-muted-foreground mt-2 text-xs">
			Tokens in all: {formatTokens(estimate.inputTokens)} read, {percent(
				estimate.cachedInputTokens,
				estimate.inputTokens
			)}% of them cached · {formatTokens(estimate.outputTokens)} written{#if estimate.reasoningTokens > 0},
				{formatTokens(estimate.reasoningTokens)} of them reasoning{/if}.
		</p>
	{/if}
	<p class="text-muted-foreground mt-2 text-xs">
		An estimate from OpenAI's list prices as of {asOf}; your OpenAI bill has the real figure.{#if estimate.partial}
			Models without a listed price aren't included.{/if}
	</p>
</section>
