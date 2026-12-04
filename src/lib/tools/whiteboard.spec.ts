import { describe, expect, it } from 'vitest';
import { assembleSessionConfig, type PromptContext } from '#lib/prompts/assemble.ts';
import { effectiveSettings } from '#lib/projects.ts';
import { defaultProject, DEFAULT_SETTINGS, type ToolCall } from '#lib/store/index.ts';
import { createRegistry } from '#lib/tools/registry.ts';
import { lastDiagram, whiteboardTools } from '#lib/tools/whiteboard.ts';

const FLOW = 'flowchart TD\n  A[Start] --> B[Done]';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle r="4"/></svg>';

const call = (over: Partial<ToolCall>): ToolCall => ({
	conversationId: 'c1',
	callId: 'call_1',
	name: 'draw_mermaid',
	kind: 'function',
	args: { source: FLOW },
	status: 'done',
	label: 'Drew a diagram on the whiteboard',
	startMs: 0,
	...over
});
const svgCall = (over: Partial<ToolCall> = {}) =>
	call({
		name: 'draw_svg',
		args: { svg: SVG },
		label: 'Drew a picture on the whiteboard',
		...over
	});

describe('the board', () => {
	it('shows the last successful call, so a new diagram replaces the old one', () => {
		const calls = [
			call({ callId: 'a', args: { source: 'flowchart TD\n  A --> B' } }),
			call({ callId: 'b', args: { source: 'flowchart TD\n  X --> Y' } })
		];
		expect(lastDiagram(calls)).toEqual({
			callId: 'b',
			kind: 'mermaid',
			source: 'flowchart TD\n  X --> Y'
		});
	});

	it('shows the drawing of either tool: Mermaid then SVG, and SVG then Mermaid', () => {
		expect(lastDiagram([call({ callId: 'a' }), svgCall({ callId: 'b' })])).toEqual({
			callId: 'b',
			kind: 'svg',
			source: SVG
		});
		expect(lastDiagram([svgCall({ callId: 'a' }), call({ callId: 'b' })])).toEqual({
			callId: 'b',
			kind: 'mermaid',
			source: FLOW
		});
	});

	it('keeps the previous drawing when a later call failed or is still being checked', () => {
		const calls = [
			call({ callId: 'a' }),
			call({ callId: 'b', status: 'error', error: 'Parse error', args: { source: 'bad' } }),
			call({ callId: 'c', status: 'running', args: { source: 'flowchart TD\n  P --> Q' } }),
			svgCall({ callId: 'd', status: 'error', error: 'not valid XML', args: { svg: '<svg' } }),
			svgCall({ callId: 'e', status: 'running' })
		];
		expect(lastDiagram(calls)).toEqual({ callId: 'a', kind: 'mermaid', source: FLOW });
		expect(lastDiagram([svgCall({ callId: 'a' }), ...calls.slice(1)])).toMatchObject({
			callId: 'a',
			kind: 'svg'
		});
	});

	it('is empty without a successful draw and ignores other tools and bad stored data', () => {
		expect(lastDiagram([])).toBeUndefined();
		expect(
			lastDiagram([
				call({ name: 'save_memory' }),
				call({ callId: 'b', status: 'error', args: { source: FLOW } }),
				call({ callId: 'c', args: {} }),
				call({ callId: 'd', args: { source: '   ' } }),
				call({ callId: 'e', args: 'not an object' }),
				// The argument is named after the tool: an SVG call with Mermaid's argument draws nothing.
				svgCall({ callId: 'f', args: { source: SVG } }),
				svgCall({ callId: 'g', args: { svg: 3 } })
			])
		).toBeUndefined();
	});

	it('redacts keys and tokens in the source before it is shown or drawn', () => {
		const key = 'sk-abcdefghijklmnopqrstuvwxyz123456';
		const token = 'ghp_abcdefghijklmnopqrstuvwxyz1234';
		const shown = lastDiagram([
			call({ args: { source: `flowchart TD\n  A["key ${key}"] --> B["${token}"]` } })
		])?.source;
		expect(shown).toBeDefined();
		expect(shown).not.toContain('abcdefghijklmnopqrstuvwxyz');
		expect(shown).toContain('sk-…3456');
		const svg = lastDiagram([
			svgCall({ args: { svg: SVG.replace('<circle', `<text>${key}</text><circle`) } })
		]);
		expect(svg?.source).not.toContain('abcdefghijklmnopqrstuvwxyz');
		expect(svg?.source).toContain('sk-…3456');
	});

	it('shows the source of a fenced call without its fence', () => {
		expect(
			lastDiagram([call({ args: { source: `\`\`\`mermaid\n${FLOW}\n\`\`\`` } })])?.source
		).toBe(FLOW);
		expect(lastDiagram([svgCall({ args: { svg: `\`\`\`svg\n${SVG}\n\`\`\`` } })])?.source).toBe(
			SVG
		);
	});
});

describe('the setting', () => {
	const deps = { validateMermaid: () => Promise.resolve(), validateSvg: () => {} };

	it('offers both tools only when the effective setting is on', () => {
		const on = { ...DEFAULT_SETTINGS, whiteboard: true };
		const off = { ...DEFAULT_SETTINGS, whiteboard: false };
		const project = defaultProject();
		expect(whiteboardTools(on, deps).map((t) => t.name)).toEqual(['draw_svg', 'draw_mermaid']);
		expect(whiteboardTools(off, deps)).toEqual([]);
		// A project override wins over the global switch, both ways.
		expect(
			whiteboardTools(effectiveSettings(off, { ...project, whiteboard: true }), deps)
		).toHaveLength(2);
		expect(whiteboardTools(effectiveSettings(on, { ...project, whiteboard: false }), deps)).toEqual(
			[]
		);
		expect(whiteboardTools(effectiveSettings(on, project), deps)).toHaveLength(2);
	});

	function config(whiteboard: boolean) {
		const settings = { ...DEFAULT_SETTINGS, whiteboard };
		const ctx: PromptContext = {
			settings,
			project: defaultProject(),
			globalMemory: '',
			projectMemory: '',
			tools: createRegistry(whiteboardTools(settings, deps)).specs
		};
		return assembleSessionConfig(ctx);
	}

	it('puts both tools and their prompt lines into the session config when on (snapshot)', () => {
		expect(config(true)).toMatchSnapshot();
	});

	it('leaves both tools and their prompt lines out of the session config when off (snapshot)', () => {
		const off = config(false);
		expect(off).toMatchSnapshot();
		expect(JSON.stringify(off)).not.toMatch(/draw_mermaid|draw_svg|whiteboard|Mermaid|SVG/i);
		expect(JSON.stringify(config(true))).toMatch(/draw_mermaid/);
		expect(JSON.stringify(config(true))).toMatch(/draw_svg/);
	});

	it('makes SVG the default and Mermaid a thing the user has to ask for (#173)', () => {
		const lines = JSON.stringify(config(true)).split('\\n');
		const mermaid = lines.find((l) => l.includes('draw_mermaid: ')) ?? '';
		const svg = lines.find((l) => l.includes('draw_svg: ')) ?? '';
		expect(mermaid).toMatch(/only when the user explicitly asks for a Mermaid/);
		expect(mermaid).toMatch(/change a Mermaid diagram they asked for earlier/);
		expect(mermaid).toMatch(/flows and other diagrams included, goes to draw_svg/);
		expect(svg).toMatch(/the default for anything the user wants drawn/);
		expect(svg).toMatch(/flows, architectures/);
		expect(svg).toMatch(/or wants to change a Mermaid diagram they asked for earlier/);
		const definitions = JSON.stringify(config(true));
		expect(definitions).toMatch(
			/Only when the user explicitly asks for Mermaid, or to change a Mermaid diagram they asked for earlier; otherwise use draw_svg/
		);
		expect(definitions).toMatch(/This is the default drawing tool/);
		expect(definitions).toMatch(
			/Use draw_mermaid only if the user explicitly asks for Mermaid or wants to change/
		);
		expect(definitions).not.toMatch(/use draw_mermaid instead|go to draw_mermaid/);
	});

	it('says the whiteboard once in the voice prompt, although two tools share the line', () => {
		const json = JSON.stringify(config(true));
		expect(json.match(/whiteboard: when the user wants/g)).toHaveLength(1);
	});
});
