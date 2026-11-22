import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, defaultProject, type Project } from '#lib/store/index.ts';
import {
	assembleSessionConfig,
	backendPrompt,
	RECAP_LIMIT,
	voicePrompt,
	type PromptContext,
	type ToolSpec
} from './assemble';

const project: Project = {
	...defaultProject(),
	id: 'p1',
	name: 'Beta launch',
	repos: ['acme/beta', 'acme/docs'],
	instructions: 'We ship on Fridays.'
};

const saveMemory: ToolSpec = {
	definition: { type: 'function', name: 'save_memory' },
	voiceHint: 'save_memory: "remember that…", "note this down"',
	backendHint: 'save_memory: one short statement per call.'
};

const full: PromptContext = {
	settings: {
		...DEFAULT_SETTINGS,
		conversationLanguage: 'Hungarian',
		globalInstructions: 'Be brief.',
		reasoningModel: 'reasoner-x'
	},
	project,
	globalMemory: '- Prefers short answers',
	projectMemory: '- Launch date: 2026-12-04',
	recap: 'Agreed to cut the export feature.',
	tools: [saveMemory]
};

const bare: PromptContext = {
	settings: DEFAULT_SETTINGS,
	project: defaultProject(),
	globalMemory: '',
	projectMemory: '',
	tools: []
};

describe('assembleSessionConfig', () => {
	it('builds the full config (snapshot)', () => {
		expect(assembleSessionConfig(full)).toMatchSnapshot();
	});

	it('builds a config with no memory, repos or tools (snapshot)', () => {
		expect(assembleSessionConfig(bare)).toMatchSnapshot();
	});

	it('uses the voice and reasoning models from settings', () => {
		const config = assembleSessionConfig(full);
		expect(config.model).toBe(DEFAULT_SETTINGS.voiceModel);
		expect(config.delegation).toMatchObject({
			type: 'responses',
			responses: {
				model: 'reasoner-x',
				tools: [{ type: 'function', name: 'save_memory' }],
				tool_choice: 'auto',
				parallel_tool_calls: false
			}
		});
	});

	it('sends voice only when set', () => {
		expect(assembleSessionConfig(bare)).not.toHaveProperty('voice');
		const config = assembleSessionConfig({
			...bare,
			settings: { ...DEFAULT_SETTINGS, voice: ' marin ' }
		});
		expect(config.voice).toBe('marin');
	});
});

describe('voicePrompt', () => {
	it('names the tools and their trigger phrases (spike lesson)', () => {
		const text = voicePrompt(full);
		expect(text).toContain('Use them without being asked');
		expect(text).toContain(saveMemory.voiceHint);
	});

	it('stays short: no memory or repos', () => {
		const text = voicePrompt(full);
		expect(text).not.toContain('Launch date');
		expect(text).not.toContain('acme/beta');
		expect(text).toContain('"Beta launch"');
		expect(text).toContain('Speak Hungarian');
	});

	it('clips a long recap', () => {
		const text = voicePrompt({ ...full, recap: 'x'.repeat(RECAP_LIMIT * 2) });
		expect(text).toContain(`${'x'.repeat(RECAP_LIMIT - 1)}…`);
		expect(text).not.toContain('x'.repeat(RECAP_LIMIT));
	});
});

describe('backendPrompt', () => {
	it('carries instructions, full memory, repos and tool usage', () => {
		const text = backendPrompt(full);
		for (const part of [
			'Be brief.',
			'We ship on Fridays.',
			'- acme/beta',
			'- acme/docs',
			'- Prefers short answers',
			'- Launch date: 2026-12-04',
			saveMemory.backendHint
		]) {
			expect(text).toContain(part);
		}
	});

	it('marks empty sections instead of leaving them out', () => {
		const text = backendPrompt(bare);
		expect(text).toContain('## Memory (global)\n(empty)');
		expect(text).toContain('No repositories are configured');
		expect(text).toContain('No tools in this session.');
	});
});
