// The hosted GitHub MCP tool (docs/gpt-live-protocol.md §2, architecture §8).
// OpenAI calls GitHub with the user's token; the page only sees mcp_call items.
import type { ToolSpec } from '#lib/prompts/assemble.ts';
import { GITHUB } from '#lib/prompts/tools.ts';

export const GITHUB_MCP_URL = 'https://api.githubcopilot.com/mcp/';
export const GITHUB_SERVER_LABEL = 'github';

/**
 * The only GitHub tools the model sees: issues and reading files.
 * ❓ Names as in the current github-mcp-server (consolidated issue_read /
 * issue_write); check them against the `mcp_list_tools` names logged in dev
 * on the first real session. If none match, the session shows an error line.
 */
export const GITHUB_ALLOWED_TOOLS = [
	'list_issues',
	'search_issues',
	'issue_read',
	'issue_write',
	'add_issue_comment',
	'get_file_contents',
	'search_code'
] as const;

/** The MCP tool, or undefined when there's no token or the project has no repos. */
export function githubTool(token: string, repos: readonly string[]): ToolSpec | undefined {
	const t = token.trim();
	if (!t || repos.length === 0) return undefined;
	return {
		definition: {
			type: 'mcp',
			server_label: GITHUB_SERVER_LABEL,
			server_url: GITHUB_MCP_URL,
			headers: { Authorization: `Bearer ${t}` },
			// No write gate in the PoC: the token's scope is the safety limit.
			require_approval: 'never',
			allowed_tools: [...GITHUB_ALLOWED_TOOLS]
		},
		voiceHint: GITHUB.voiceHint,
		backendHint: GITHUB.backendHint,
		usesRepos: true
	};
}
