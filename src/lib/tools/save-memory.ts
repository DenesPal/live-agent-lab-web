// save_memory (docs/gpt-live-protocol.md §2): appends one note to project or
// global memory.
import { SAVE_MEMORY } from '#lib/prompts/tools.ts';
import { GLOBAL_MEMORY, type JsonValue, type MemoryScope } from '#lib/store/index.ts';
import { ToolError, type FunctionTool } from './registry';

export const SAVE_MEMORY_DEFINITION = {
	type: 'function',
	name: 'save_memory',
	description: SAVE_MEMORY.description,
	parameters: {
		type: 'object',
		properties: {
			scope: { type: 'string', enum: ['project', 'global'] },
			text: { type: 'string', description: SAVE_MEMORY.textDescription }
		},
		required: ['scope', 'text'],
		additionalProperties: false
	},
	strict: true
};

export interface SaveMemoryArgs {
	scope: 'project' | 'global';
	text: string;
}

export function parseSaveMemoryArgs(args: JsonValue): SaveMemoryArgs {
	const a = args !== null && typeof args === 'object' && !Array.isArray(args) ? args : {};
	const text = typeof a.text === 'string' ? a.text.trim() : '';
	if (!text) throw new ToolError('Nothing to save: text is empty.');
	// Project memory unless global was asked for explicitly.
	return { scope: a.scope === 'global' ? 'global' : 'project', text };
}

export function saveMemoryTool(deps: {
	projectId: string;
	append(scope: MemoryScope, text: string): Promise<unknown>;
}): FunctionTool {
	const where = (scope: SaveMemoryArgs['scope']) =>
		scope === 'global' ? 'global memory' : 'project memory';
	const scopeOf = (args: JsonValue) => {
		try {
			return parseSaveMemoryArgs(args).scope;
		} catch {
			return 'project';
		}
	};
	return {
		name: 'save_memory',
		spec: {
			definition: SAVE_MEMORY_DEFINITION,
			voiceHint: SAVE_MEMORY.voiceHint,
			backendHint: SAVE_MEMORY.backendHint
		},
		label: (args) => `Saving to ${where(scopeOf(args))}…`,
		doneLabel: (args) => {
			const { scope, text } = parseSaveMemoryArgs(args);
			return `Saved to ${where(scope)}: ${text}`;
		},
		async run(args) {
			const { scope, text } = parseSaveMemoryArgs(args);
			await deps.append(scope === 'global' ? GLOBAL_MEMORY : deps.projectId, text);
			return { saved: true, scope, text };
		}
	};
}
