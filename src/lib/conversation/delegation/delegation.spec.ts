import { describe, expect, it, vi } from 'vitest';
import type { BackendEnvelope, JsonObject, LiveSession } from '#lib/live/index.ts';
import { assembleSessionConfig, type PromptContext } from '#lib/prompts/assemble.ts';
import { EMPTY_REGISTRY } from '#lib/tools/registry.ts';
import { DEFAULT_SETTINGS, defaultProject } from '#lib/store/index.ts';
import { createDelegationMode, type DelegationDeps } from './index';
import { ResponsesDelegation } from './responses-delegation';

const ctx: PromptContext = {
	settings: DEFAULT_SETTINGS,
	project: defaultProject(),
	globalMemory: '',
	projectMemory: '',
	tools: []
};

function setup(session?: Partial<LiveSession>) {
	const resultSent = vi.fn();
	const onUsage = vi.fn();
	const deps: DelegationDeps = {
		conversationId: 'c1',
		registry: EMPTY_REGISTRY,
		reasoningModel: 'reasoner-x',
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
