import { describe, expect, it } from 'vitest';
import { createRegistry, ToolError } from './registry';
import { parseSaveMemoryArgs, SAVE_MEMORY_DEFINITION, saveMemoryTool } from './save-memory';

describe('save_memory', () => {
	it('matches the schema from the spike', () => {
		expect(SAVE_MEMORY_DEFINITION).toMatchObject({
			type: 'function',
			name: 'save_memory',
			strict: true,
			parameters: { required: ['scope', 'text'], additionalProperties: false }
		});
	});

	it('defaults to project scope and rejects empty text', () => {
		expect(parseSaveMemoryArgs({ scope: 'nonsense', text: ' x ' })).toEqual({
			scope: 'project',
			text: 'x'
		});
		expect(parseSaveMemoryArgs({ scope: 'global', text: 'y' }).scope).toBe('global');
		expect(() => parseSaveMemoryArgs({ scope: 'project', text: '  ' })).toThrow(ToolError);
		expect(() => parseSaveMemoryArgs('oops')).toThrow(ToolError);
	});

	it('appends to the project or global document', async () => {
		const appended: [string, string][] = [];
		const tool = saveMemoryTool({
			projectId: 'p1',
			append: (scope, text) => Promise.resolve(appended.push([scope, text]))
		});
		expect(tool.label({ scope: 'global', text: 'a' })).toBe('Saving to global memory…');
		expect(await tool.run({ scope: 'project', text: 'We use SvelteKit' })).toEqual({
			saved: true,
			scope: 'project',
			text: 'We use SvelteKit'
		});
		await tool.run({ scope: 'global', text: 'Prefers short answers' });
		expect(appended).toEqual([
			['p1', 'We use SvelteKit'],
			['global', 'Prefers short answers']
		]);
		expect(tool.doneLabel?.({ scope: 'project', text: 'x' }, null)).toBe(
			'Saved to project memory: x'
		);
	});

	it('registers by name and refuses duplicates', () => {
		const tool = saveMemoryTool({ projectId: 'p', append: () => Promise.resolve() });
		const registry = createRegistry([tool]);
		expect(registry.function('save_memory')).toBe(tool);
		expect(registry.specs).toEqual([tool.spec]);
		expect(() => createRegistry([tool, tool])).toThrow();
	});
});
