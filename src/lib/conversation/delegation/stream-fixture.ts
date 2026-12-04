// Test helpers: a `/v1/responses` reply as the server-sent events a streamed request gets.
import type { JsonObject } from '#lib/live/index.ts';

/** Event types a response's items stream as, in the order the API sends them. */
export function replyEvents(response: JsonObject): JsonObject[] {
	const output = Array.isArray(response.output) ? (response.output as JsonObject[]) : [];
	const status = typeof response.status === 'string' ? response.status : 'completed';
	const events: JsonObject[] = [
		{ type: 'response.created', response: { id: response.id, status: 'in_progress', output: [] } }
	];
	output.forEach((item, i) => {
		events.push({ type: 'response.output_item.added', output_index: i, item });
		events.push({ type: 'response.output_item.done', output_index: i, item });
	});
	events.push({
		type:
			status === 'failed' || status === 'incomplete' ? `response.${status}` : 'response.completed',
		response
	});
	return events;
}

/** A 200 reply streaming `events`, cut into `chunkSize` bytes (to split events across reads). */
export function sseResponse(
	events: (JsonObject | string)[],
	options: { chunkSize?: number; error?: Error } = {}
): Response {
	const text = events
		.map((e) =>
			typeof e === 'string' ? e : `event: ${e.type as string}\ndata: ${JSON.stringify(e)}\n\n`
		)
		.join('');
	const bytes = new TextEncoder().encode(text);
	const size = options.chunkSize ?? bytes.length;
	let at = 0;
	const stream = new ReadableStream<Uint8Array>({
		pull(controller) {
			if (at >= bytes.length) {
				if (options.error) controller.error(options.error);
				else controller.close();
				return;
			}
			controller.enqueue(bytes.slice(at, at + size));
			at += size;
		}
	});
	return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
}

/** A whole reply as a streamed one. */
export const streamedReply = (response: JsonObject, chunkSize?: number): Response =>
	sseResponse(replyEvents(response), { chunkSize });
