import { describe, expect, it, vi } from 'vitest';
import type { BackendEnvelope, JsonObject, LiveSession } from '#lib/live/index.ts';
import { assembleSessionConfig, type PromptContext } from '#lib/prompts/assemble.ts';
import { EMPTY_REGISTRY } from '#lib/tools/registry.ts';
import { DEFAULT_SETTINGS, defaultProject } from '#lib/store/index.ts';
import { createDelegationMode, type DelegationDeps } from './index';
import { ClientDelegation } from './client-delegation';
import { ResponsesDelegation } from './responses-delegation';

const ctx: PromptContext = {
	settings: DEFAULT_SETTINGS,
	project: defaultProject(),
	globalMemory: '',
	projectMemory: '',
	tools: []
};

function setup(session?: Partial<LiveSession>, settings = DEFAULT_SETTINGS) {
	const resultSent = vi.fn();
	const onUsage = vi.fn();
	const deps: DelegationDeps = {
		conversationId: 'c1',
		registry: EMPTY_REGISTRY,
		settings,
		reasoningModel: 'reasoner-x',
		fetch: () => Promise.reject(new Error('not used')),
		deliver: () => {},
		sinceStart: () => 0,
		liveSession: () => session as LiveSession | undefined,
		resultSent,
		saveToolCall: async () => {},
		onChange: vi.fn(),
		onUsage,
		sleep: () => new Promise<void>(() => {})
	};
	return { resultSent, onUsage, mode: createDelegationMode(deps) };
}

const done = (response: JsonObject): BackendEnvelope => ({
	eventType: 'response.completed',
	event: { type: 'response.completed', response }
});

describe('createDelegationMode', () => {
	it('returns the Responses mode', () => {
		expect(setup().mode).toBeInstanceOf(ResponsesDelegation);
	});

	it('builds the session config the prompts module builds', () => {
		expect(setup().mode.sessionConfig(ctx)).toEqual(assembleSessionConfig(ctx));
	});

	it('returns the Client mode when the conversation’s settings say so (#138)', () => {
		const client = setup(undefined, { ...DEFAULT_SETTINGS, delegationMode: 'client' });
		expect(client.mode).toBeInstanceOf(ClientDelegation);
		expect(
			setup(undefined, { ...DEFAULT_SETTINGS, delegationMode: 'responses' }).mode
		).toBeInstanceOf(ResponsesDelegation);
	});
});

describe('client session config (#138)', () => {
	const saveMemory = {
		definition: { type: 'function', name: 'save_memory' },
		voiceHint: 'save_memory: "remember that…"',
		backendHint: 'save_memory: one short statement per call.'
	};
	const client = { ...DEFAULT_SETTINGS, delegationMode: 'client' as const };
	const withTools = {
		...ctx,
		settings: { ...client, voice: 'marin', reasoningModel: 'reasoner-x' },
		project: { ...ctx.project, name: 'Beta', instructions: 'We ship on Fridays.' },
		tools: [saveMemory]
	};

	it('is a client delegation with no backend of its own (snapshot)', () => {
		const config = setup(undefined, client).mode.sessionConfig(withTools);
		expect(config.delegation).toEqual({ type: 'client' });
		expect(config).toMatchSnapshot();
	});

	it('has a backend prompt that explains the transcript it will get (snapshot)', () => {
		const mode = setup(undefined, client).mode as ClientDelegation;
		mode.sessionConfig(withTools);
		expect((mode as unknown as { instructions: string }).instructions).toMatchSnapshot();
	});

	it('tells the voice model the same things as in Responses mode, and the backend how requests arrive', () => {
		const responses = assembleSessionConfig(withTools);
		const config = setup(undefined, client).mode.sessionConfig(withTools);
		expect(config.instructions).toBe(responses.instructions);
		expect(config.audio).toEqual(responses.audio);
	});

	it('Responses mode asks for a service tier only when one is set', () => {
		const tier = {
			...withTools,
			settings: { ...withTools.settings, serviceTier: 'priority' as const }
		};
		const delegation = assembleSessionConfig(tier).delegation as {
			responses: Record<string, unknown>;
		};
		expect(delegation.responses.service_tier).toBe('priority');
		const none = assembleSessionConfig(withTools).delegation as {
			responses: Record<string, unknown>;
		};
		expect(none.responses).not.toHaveProperty('service_tier');
	});
});

describe('delegation marks (#157)', () => {
	const delegated = { type: 'delegation' as const, id: 'item_1', offsetMs: 900 };

	it('Responses mode marks a delegation and the words around it', () => {
		const { mode } = setup();
		mode.handleSessionEvent({ type: 'transcriptDelta', speaker: 'user', text: 'Hi' });
		mode.handleSessionEvent({ ...delegated, target: 'responses' });
		mode.handleSessionEvent({ ...delegated, target: 'responses' });
		mode.handleSessionEvent({ type: 'transcriptDelta', speaker: 'assistant', text: 'One sec' });
		expect(mode.toolCalls()).toHaveLength(1);
		expect(mode.toolCalls()[0]).toMatchObject({
			name: 'session.delegation',
			args: { id: 'item_1', target: 'responses', offsetMs: 900, speechEndMs: 0, voiceMs: 0 }
		});
	});

	it('both modes give the words’ place on the session timeline, so late words find their delegation', () => {
		for (const settings of [
			DEFAULT_SETTINGS,
			{ ...DEFAULT_SETTINGS, delegationMode: 'client' as const }
		]) {
			const { mode } = setup(undefined, settings);
			mode.handleSessionEvent({
				...delegated,
				target: settings.delegationMode === 'client' ? 'client' : 'responses'
			});
			mode.handleSessionEvent({
				type: 'transcriptDelta',
				speaker: 'user',
				text: 'late',
				startMs: 500,
				endMs: 800
			});
			expect(mode.toolCalls()[0].args).toHaveProperty('speechEndMs', 0);
		}
	});

	it('Client mode marks the delegations it takes, not those for another target', () => {
		const { mode } = setup(undefined, { ...DEFAULT_SETTINGS, delegationMode: 'client' });
		mode.handleSessionEvent({ type: 'transcriptDelta', speaker: 'user', text: 'Hi' });
		mode.handleSessionEvent({ ...delegated, target: 'responses' });
		expect(mode.toolCalls()).toHaveLength(0);
		mode.handleSessionEvent({ ...delegated, target: 'client' });
		mode.handleSessionEvent({ ...delegated, target: 'client' });
		expect(mode.toolCalls().map((c) => [c.name, c.args])).toEqual([
			['session.delegation', { id: 'item_1', target: 'client', offsetMs: 900, speechEndMs: 0 }]
		]);
	});
});

describe('ResponsesDelegation', () => {
	it('counts a finished response once and reports the usage', () => {
		const { mode, onUsage } = setup();
		const reply = { id: 'r1', model: 'm1', usage: { input_tokens: 10, output_tokens: 5 } };
		mode.handleBackendEvent(done(reply));
		mode.handleBackendEvent(done(reply));
		expect(mode.backendUsage()).toHaveLength(1);
		expect(mode.backendUsage()[0]).toMatchObject({ model: 'm1', inputTokens: 10 });
		expect(onUsage).toHaveBeenCalledTimes(1);
	});

	it('sends typed input without asking for an answer, and fails when the session is gone', () => {
		const sendUserMessage = vi.fn(() => ({ ok: true as const }));
		const send = vi.fn(() => true);
		const message = { text: 'hi', images: [], files: [] };
		expect(setup({ sendUserMessage, send }).mode.sendUserInput(message)).toEqual({
			ok: true
		});
		expect(send).toHaveBeenCalledWith({ type: 'response.create' });
		expect(sendUserMessage).toHaveBeenCalledWith(message, { respond: false });
		expect(setup().mode.sendUserInput(message)).toEqual({ ok: false, reason: 'closed' });
	});

	it('answers a function call through the session and tells the farewell', () => {
		const sendFunctionResult = vi.fn(() => true);
		const { mode, resultSent } = setup({ sendFunctionResult });
		mode.handleBackendEvent({
			eventType: 'response.output_item.done',
			event: {},
			item: { type: 'function_call', call_id: 'k1', name: 'nope', arguments: '{}' }
		});
		expect(sendFunctionResult).toHaveBeenCalledWith('k1', { error: 'Unknown tool: nope' });
		expect(resultSent).toHaveBeenCalled();
		expect(mode.toolCalls()).toHaveLength(1);
	});

	it('does not send a function result when the session is not live', () => {
		const { mode, resultSent } = setup();
		mode.handleBackendEvent({
			eventType: 'response.output_item.done',
			event: {},
			item: { type: 'function_call', call_id: 'k2', name: 'nope', arguments: '{}' }
		});
		expect(resultSent).not.toHaveBeenCalled();
		expect(mode.toolCalls()).toHaveLength(1);
	});
});
