import { describe, expect, it } from 'vitest';
import { createDispatcher, deltaText } from './dispatch';
import { memoryLogger } from './fakes';

const setup = () => {
	const logger = memoryLogger();
	return { logger, d: createDispatcher(logger) };
};
const msg = (o: unknown) => JSON.stringify(o);

describe('dispatcher', () => {
	it('emits started with the session id', () => {
		const { d } = setup();
		expect(d.dispatch(msg({ type: 'session.started', session: { id: 's1' } }))).toEqual([
			{ type: 'started', sessionId: 's1' }
		]);
		expect(
			d.dispatch(msg({ type: 'session.started', session: { id: 's2', model: 'gpt-live-1.1' } }))
		).toEqual([{ type: 'started', sessionId: 's2', model: 'gpt-live-1.1' }]);
	});

	it('maps transcript deltas to speakers', () => {
		const { d } = setup();
		expect(d.dispatch(msg({ type: 'session.input_transcript.delta', delta: 'Szia' }))).toEqual([
			{ type: 'transcriptDelta', speaker: 'user', text: 'Szia' }
		]);
		expect(d.dispatch(msg({ type: 'session.output_transcript.delta', delta: 'Hi' }))).toEqual([
			{ type: 'transcriptDelta', speaker: 'assistant', text: 'Hi' }
		]);
	});

	it('carries the timeline of a transcript delta when the server sends it (#138)', () => {
		const { d } = setup();
		expect(
			d.dispatch(
				msg({
					type: 'session.input_transcript.delta',
					delta: ' Hello',
					start_ms: 3200,
					end_ms: 3400
				})
			)
		).toEqual([
			{ type: 'transcriptDelta', speaker: 'user', text: ' Hello', startMs: 3200, endMs: 3400 }
		]);
		// Not a number, or negative: left out rather than guessed.
		expect(
			d.dispatch(
				msg({ type: 'session.output_transcript.delta', delta: 'Hi', start_ms: 'x', end_ms: -5 })
			)
		).toEqual([{ type: 'transcriptDelta', speaker: 'assistant', text: 'Hi' }]);
	});

	it('emits a client delegation request with its id and offset (#138)', () => {
		const { d, logger } = setup();
		expect(
			d.dispatch(
				msg({
					type: 'session.delegation.created',
					offset_ms: 22000,
					delegation: { id: 'item_1', type: 'delegation', target: 'client' }
				})
			)
		).toEqual([{ type: 'delegation', id: 'item_1', offsetMs: 22000, target: 'client' }]);
		expect(logger.lines.some((l) => l.includes('unknown event type'))).toBe(false);
		// Without an id there is nothing to answer: ignored, and said once.
		expect(d.dispatch(msg({ type: 'session.delegation.created', delegation: {} }))).toEqual([]);
		expect(d.dispatch(msg({ type: 'session.delegation.created' }))).toEqual([]);
		expect(logger.lines.filter((l) => l.includes('without a delegation id'))).toHaveLength(1);
	});

	it('knows the acknowledgements of commentary and thinking appends and ignores them', () => {
		const { d, logger } = setup();
		for (const type of ['session.commentary.appended', 'session.thinking.appended']) {
			expect(
				d.dispatch(msg({ type, start_ms: 40400, end_ms: 40600, client_event_id: 'e' }))
			).toEqual([]);
		}
		expect(logger.lines.some((l) => l.includes('unknown event type'))).toBe(false);
	});

	it('reads the delta text from delta, then text, then content', () => {
		expect(deltaText({ delta: 'a', text: 'b', content: 'c' })).toBe('a');
		expect(deltaText({ text: 'b', content: 'c' })).toBe('b');
		expect(deltaText({ content: 'c' })).toBe('c');
		expect(deltaText({ delta: 5 })).toBe('');
	});

	it('drops empty deltas', () => {
		const { d } = setup();
		expect(d.dispatch(msg({ type: 'session.output_transcript.delta' }))).toEqual([]);
	});

	it('emits usage for session.usage.* and closed with usage', () => {
		const { d } = setup();
		expect(d.dispatch(msg({ type: 'session.usage.updated', usage: { total_tokens: 5 } }))).toEqual([
			{ type: 'usage', usage: { total_tokens: 5 } }
		]);
		expect(d.dispatch(msg({ type: 'session.closed', usage: { total_tokens: 9 } }))).toEqual([
			{ type: 'closed', usage: { total_tokens: 9 } }
		]);
		expect(d.dispatch(msg({ type: 'session.closed', session: { usage: { t: 1 } } }))).toEqual([
			{ type: 'closed', usage: { t: 1 } }
		]);
	});

	it('unwraps response.event envelopes', () => {
		const { d } = setup();
		const item = { type: 'function_call', call_id: 'c1', name: 'save_memory', arguments: '{}' };
		const [ev] = d.dispatch(
			msg({
				type: 'response.event',
				delegation_id: 'item_1',
				event: { type: 'response.output_item.done', item }
			})
		);
		expect(ev).toEqual({
			type: 'backendEvent',
			envelope: {
				delegationId: 'item_1',
				eventType: 'response.output_item.done',
				event: { type: 'response.output_item.done', item },
				item
			}
		});
	});

	it('maps error events', () => {
		const { d } = setup();
		expect(
			d.dispatch(msg({ type: 'error', error: { message: 'bad', code: 'invalid_value' } }))
		).toEqual([{ type: 'error', message: 'bad', code: 'invalid_value' }]);
		expect(d.dispatch(msg({ type: 'error' }))[0]).toMatchObject({ type: 'error' });
	});

	it('never throws on junk and logs unknown types once', () => {
		const { d, logger } = setup();
		expect(d.dispatch('not json')).toEqual([]);
		expect(d.dispatch('still not json')).toEqual([]);
		expect(d.dispatch(42)).toEqual([]);
		expect(d.dispatch('[1,2]')).toEqual([]);
		expect(d.dispatch(msg({ type: 'something.new', x: 1 }))).toEqual([]);
		expect(d.dispatch(msg({ type: 'something.new', x: 2 }))).toEqual([]);
		expect(logger.lines.filter((l) => l.includes('non-JSON'))).toHaveLength(1);
		expect(logger.lines.filter((l) => l.includes('unknown event type something.new'))).toHaveLength(
			1
		);
	});

	it('logs the first event of each known type, redacted', () => {
		const { d, logger } = setup();
		const fake = ['sk', 'proj', 'abcdefghijklmnop1234'].join('-');
		d.dispatch(msg({ type: 'session.started', note: fake }));
		d.dispatch(msg({ type: 'session.started' }));
		const lines = logger.lines.filter((l) => l.includes('session.started'));
		expect(lines).toHaveLength(1);
		expect(lines[0]).not.toContain(fake);
	});
});
