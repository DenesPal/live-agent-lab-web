// end_session (#115): the user wants to leave. The backend calls this; the
// page ends the session after the goodbye has been spoken, so the usual stop
// hook (summary, memory) runs as with the Stop button.
import { END_SESSION } from '#lib/prompts/tools.ts';
import type { JsonValue } from '#lib/store/index.ts';
import { ToolError, type FunctionTool } from './registry';

export const END_SESSION_DEFINITION = {
	type: 'function',
	name: 'end_session',
	description: END_SESSION.description,
	parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
	strict: true
};

export function endSessionTool(deps: { end(): void }): FunctionTool {
	return {
		name: 'end_session',
		spec: {
			definition: END_SESSION_DEFINITION,
			voiceHint: END_SESSION.voiceHint,
			backendHint: END_SESSION.backendHint
		},
		label: () => 'Ending the session…',
		run(args: JsonValue) {
			// The schema takes no arguments: anything else is not the call the prompt describes.
			if (args === null || typeof args !== 'object' || Array.isArray(args)) {
				throw new ToolError('end_session takes no arguments.');
			}
			if (Object.keys(args).length > 0) throw new ToolError('end_session takes no arguments.');
			deps.end();
			return Promise.resolve({ ending: true, next: END_SESSION.result });
		}
	};
}
