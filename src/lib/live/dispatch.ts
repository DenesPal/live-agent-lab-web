// Parses data-channel messages into typed LiveEvents (docs/gpt-live-protocol.md §4–§5).
// Tolerant by design: unknown or malformed events are logged once and ignored.
import { redactText } from '#lib/redact.ts';
import type { BackendEnvelope, JsonObject, JsonValue, LiveEvent, Logger } from './types';

function isObject(v: JsonValue | undefined): v is JsonObject {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function str(v: JsonValue | undefined): string | undefined {
	return typeof v === 'string' ? v : undefined;
}

/**
 * The transcript delta text field isn't pinned yet (❓ in the protocol doc).
 * The spike read `delta ?? text ?? content`; keep that order.
 */
export function deltaText(ev: JsonObject): string {
	return str(ev.delta) ?? str(ev.text) ?? str(ev.content) ?? '';
}

/** A finite, non-negative number field (timestamps in milliseconds), else undefined. */
function ms(v: JsonValue | undefined): number | undefined {
	return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined;
}

function errorFields(ev: JsonObject): { message: string; code?: string } {
	const err = isObject(ev.error) ? ev.error : ev;
	return {
		message: str(err.message) ?? str(ev.message) ?? 'Unknown error from the API',
		code: str(err.code) ?? str(err.type)
	};
}

/** Event types the dispatcher understands. */
const KNOWN = new Set([
	'session.started',
	'session.input_transcript.delta',
	'session.output_transcript.delta',
	'session.closed',
	'session.delegation.created',
	// The acknowledgements of the app's own `session.commentary.append` / `session.thinking.append`.
	'session.commentary.appended',
	'session.thinking.appended',
	'response.event',
	'error'
]);

/** Matches the usage event, whose exact name is ❓ (`session.usage.updated` as logged). */
const USAGE_TYPE = /^session\.usage(\.|$)/;

export interface Dispatcher {
	/** Parses one raw message; returns zero or more events. Never throws. */
	dispatch(raw: unknown): LiveEvent[];
}

export function createDispatcher(logger: Logger): Dispatcher {
	const seen = new Set<string>();
	/** Warns once per kind of malformed message, so a noisy channel can't flood the console. */
	const warnOnce = (kind: string, message: string) => {
		if (seen.has(`!${kind}`)) return;
		seen.add(`!${kind}`);
		logger.warn(message);
	};

	/** Logs the first event of every type (redacted, truncated) so field names can be pinned. */
	function logFirst(type: string, ev: JsonObject) {
		if (seen.has(type)) return;
		seen.add(type);
		const known = KNOWN.has(type) || USAGE_TYPE.test(type);
		const sample = redactText(JSON.stringify(ev)).slice(0, 500);
		logger.debug(`${known ? 'first' : 'unknown'} event type ${type}: ${sample}`);
	}

	return {
		dispatch(raw) {
			if (typeof raw !== 'string') {
				warnOnce('binary', 'ignored non-text data-channel message (logged once)');
				return [];
			}
			let parsed: JsonValue;
			try {
				parsed = JSON.parse(raw) as JsonValue;
			} catch {
				warnOnce(
					'json',
					`ignored non-JSON data-channel message (logged once): ${redactText(raw).slice(0, 200)}`
				);
				return [];
			}
			if (!isObject(parsed)) return [];
			const ev = parsed;
			const type = str(ev.type) ?? '(no type)';
			logFirst(type, ev);

			switch (type) {
				case 'session.started': {
					const session = isObject(ev.session) ? ev.session : undefined;
					const model = str(session?.model)?.trim();
					return [
						{
							type: 'started',
							sessionId: str(session?.id) ?? str(ev.session_id),
							...(model && { model })
						}
					];
				}
				case 'session.input_transcript.delta':
				case 'session.output_transcript.delta': {
					const text = deltaText(ev);
					if (!text) return [];
					const speaker = type === 'session.input_transcript.delta' ? 'user' : 'assistant';
					const startMs = ms(ev.start_ms);
					const endMs = ms(ev.end_ms);
					return [
						{
							type: 'transcriptDelta',
							speaker,
							text,
							...(startMs !== undefined && { startMs }),
							...(endMs !== undefined && { endMs })
						}
					];
				}
				case 'session.delegation.created': {
					const delegation = isObject(ev.delegation) ? ev.delegation : undefined;
					const id = str(delegation?.id);
					if (!id) {
						warnOnce('delegation', 'ignored session.delegation.created without a delegation id');
						return [];
					}
					const offsetMs = ms(ev.offset_ms);
					const target = str(delegation?.target);
					return [
						{
							type: 'delegation',
							id,
							...(offsetMs !== undefined && { offsetMs }),
							...(target && { target })
						}
					];
				}
				case 'session.closed': {
					const session = isObject(ev.session) ? ev.session : undefined;
					const usage = ev.usage ?? session?.usage;
					return [{ type: 'closed', usage }];
				}
				case 'response.event': {
					const inner = isObject(ev.event) ? ev.event : undefined;
					if (!inner) return [];
					const envelope: BackendEnvelope = {
						delegationId: str(ev.delegation_id),
						eventType: str(inner.type) ?? '',
						event: inner,
						item: isObject(inner.item) ? inner.item : undefined
					};
					return [{ type: 'backendEvent', envelope }];
				}
				case 'error':
					return [{ type: 'error', ...errorFields(ev) }];
				default:
					if (USAGE_TYPE.test(type)) return [{ type: 'usage', usage: ev.usage ?? ev }];
					return [];
			}
		}
	};
}
