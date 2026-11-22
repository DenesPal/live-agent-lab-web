import { describe, expect, it } from 'vitest';
import { GITHUB_ALLOWED_TOOLS, GITHUB_MCP_URL, githubTool } from './github';

describe('githubTool', () => {
	const token = ['github', 'pat', 'TESTONLY'].join('_');

	it('is offered only with a token and at least one repo', () => {
		expect(githubTool('', ['a/b'])).toBeUndefined();
		expect(githubTool('  ', ['a/b'])).toBeUndefined();
		expect(githubTool(token, [])).toBeUndefined();
	});

	it('builds the hosted MCP definition with the minimal tool list', () => {
		const spec = githubTool(` ${token} `, ['a/b']);
		expect(spec?.definition).toEqual({
			type: 'mcp',
			server_label: 'github',
			server_url: GITHUB_MCP_URL,
			headers: { Authorization: `Bearer ${token}` },
			require_approval: 'never',
			allowed_tools: [...GITHUB_ALLOWED_TOOLS]
		});
		expect(spec?.voiceHint).toContain('list my open issues');
		expect(spec?.backendHint).toContain('exact owner/name');
	});
});
