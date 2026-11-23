// The tools OpenAI runs for the delegation (hosted MCP and built-in), as offered for one session.
import type { ToolSpec } from '#lib/prompts/assemble.ts';
import type { Settings } from '#lib/store/index.ts';
import { webSearchTool } from './web-search.ts';

/**
 * GitHub's MCP server when a token and repos are set, then web search unless
 * the (effective) settings turn it off (#52). Web search runs on OpenAI's
 * side, so it needs no token and works in every project.
 */
export function hostedTools(
	settings: Pick<Settings, 'webSearch'>,
	github: ToolSpec | undefined
): ToolSpec[] {
	return [...(github ? [github] : []), ...(settings.webSearch ? [webSearchTool()] : [])];
}
