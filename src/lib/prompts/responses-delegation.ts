// The prompt-side parts of Responses delegation (#137): the voice model hands work to a
// reasoning model through the Responses API (docs/gpt-live-protocol.md §2).
import type { JsonObject } from '#lib/live/index.ts';
import type { DelegationPrompts, PromptContext } from './assemble';
import { BACKEND_TYPED_INPUT, VOICE_TYPED_INPUT } from './typed-input';

function delegation(ctx: PromptContext, instructions: string): JsonObject {
	const responses: JsonObject = { model: ctx.settings.reasoningModel, instructions };
	// Left out unless chosen, so the session config is unchanged by default (#138).
	if (ctx.settings.serviceTier) responses.service_tier = ctx.settings.serviceTier;
	// The spike always sent tools; with none, leave the tool fields out rather than send `[]`.
	if (ctx.tools.length > 0) {
		responses.tools = ctx.tools.map((t) => t.definition);
		responses.tool_choice = 'auto';
		responses.parallel_tool_calls = false;
	}
	return { type: 'responses', responses };
}

export const RESPONSES_PROMPTS: DelegationPrompts = {
	voiceTypedInput: VOICE_TYPED_INPUT,
	backendTypedInput: BACKEND_TYPED_INPUT,
	delegation
};
