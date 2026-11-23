// The tool registry: name → definition (for the session config) + handler (run
// by the page). Hosted MCP and built-in tools have a definition only; OpenAI runs them.
import type { JsonValue } from '#lib/store/index.ts';
import type { ToolSpec } from '#lib/prompts/assemble.ts';

/** A function tool the page runs when the backend calls it. */
export interface FunctionTool {
	name: string;
	spec: ToolSpec;
	/** The activity line while it runs, e.g. "Saving to project memory…". */
	label(args: JsonValue): string;
	/** Runs the tool. Throws `ToolError` for bad arguments or failures the model should hear about. */
	run(args: JsonValue): Promise<JsonValue>;
	/** The activity line once done; defaults to the running label without the ellipsis. */
	doneLabel?(args: JsonValue, result: JsonValue): string;
}

export interface ToolRegistry {
	/** Every tool offered to the backend, in a stable order. */
	readonly specs: readonly ToolSpec[];
	function(name: string): FunctionTool | undefined;
}

export class ToolError extends Error {
	override name = 'ToolError';
}

export function createRegistry(
	functions: readonly FunctionTool[],
	hosted: readonly ToolSpec[] = []
): ToolRegistry {
	const byName = new Map(functions.map((t) => [t.name, t]));
	if (byName.size !== functions.length) throw new Error('Duplicate tool name.');
	return {
		specs: [...functions.map((t) => t.spec), ...hosted],
		function: (name) => byName.get(name)
	};
}

export const EMPTY_REGISTRY: ToolRegistry = createRegistry([]);
