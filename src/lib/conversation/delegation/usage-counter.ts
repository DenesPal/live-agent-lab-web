// Token usage of the backend's replies, per model (#88), shared by both delegation modes: a
// finished response is counted once, however often its completion event arrives.
import type { JsonObject } from '#lib/live/index.ts';
import type { TokenUsage } from '#lib/store/index.ts';
import { addUsage, RESPONSE_DONE_EVENTS, responseUsage } from '#lib/usage.ts';

export class UsageCounter {
	private usage: TokenUsage[] = [];
	/** Responses already counted, so a repeated completion event isn't counted twice. */
	private readonly counted = new Set<string>();

	constructor(
		/** Names the model when a reply doesn't. */
		private readonly fallbackModel: string,
		/** Called when the totals changed. */
		private readonly changed: () => void
	) {}

	list(): TokenUsage[] {
		return this.usage;
	}

	/** Adds a finished response's usage (#88). Other events are ignored. */
	count(eventType: string, event: JsonObject): void {
		if (!RESPONSE_DONE_EVENTS.has(eventType)) return;
		const response = event.response;
		const used = responseUsage(response, this.fallbackModel);
		if (!used) return;
		const id = (response as { id?: unknown }).id;
		if (typeof id === 'string') {
			if (this.counted.has(id)) return;
			this.counted.add(id);
		}
		this.usage = addUsage(this.usage, used);
		this.changed();
	}
}
