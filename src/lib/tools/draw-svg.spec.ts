import { describe, expect, it } from 'vitest';
import { ToolCallTracker } from '#lib/conversation/tool-calls.ts';
import type { JsonValue } from '#lib/store/index.ts';
import { DRAW_SVG_DEFINITION, drawSvgTool, parseSvgArgs } from '#lib/tools/draw-svg.ts';
import { lastDiagram } from '#lib/tools/whiteboard.ts';
import { createRegistry, ToolError } from '#lib/tools/registry.ts';
import { SVG_LIMIT, SvgError } from '#lib/whiteboard/svg.ts';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle r="4"/></svg>';

describe('draw_svg arguments', () => {
	it('has a strict schema asking for the svg only', () => {
		expect(DRAW_SVG_DEFINITION).toMatchObject({
			name: 'draw_svg',
			strict: true,
			parameters: {
				required: ['svg'],
				additionalProperties: false,
				properties: { svg: { type: 'string' } }
			}
		});
	});

	it('takes the svg as text, trimmed, without a Markdown fence', () => {
		expect(parseSvgArgs({ svg: `\n  ${SVG}\n` })).toBe(SVG);
		expect(parseSvgArgs({ svg: `\`\`\`svg\n${SVG}\n\`\`\`` })).toBe(SVG);
	});

	it('rejects a missing, non-text, empty or huge svg', () => {
		for (const args of [{}, null, [], 'x', { svg: 3 }, { svg: '  ' }, { source: SVG }]) {
			expect(() => parseSvgArgs(args as JsonValue)).toThrow(ToolError);
		}
		expect(() => parseSvgArgs({ svg: 'x'.repeat(SVG_LIMIT + 1) })).toThrow(/too big/);
		expect(parseSvgArgs({ svg: 'x'.repeat(SVG_LIMIT) })).toHaveLength(SVG_LIMIT);
		// The limit is in bytes: 3-byte characters go over it sooner.
		expect(() => parseSvgArgs({ svg: '€'.repeat(Math.ceil(SVG_LIMIT / 3) + 1) })).toThrow(
			/too big/
		);
	});
});

describe('draw_svg tool', () => {
	it('answers ok when the svg is valid, and passes the cleaned svg on', async () => {
		const seen: string[] = [];
		const tool = drawSvgTool({ validate: (s) => void seen.push(s) });
		await expect(tool.run({ svg: `\`\`\`\n${SVG}\n\`\`\`` })).resolves.toMatchObject({ ok: true });
		expect(seen).toEqual([SVG]);
	});

	it('hands the reason back to the model, and says the board is unchanged', async () => {
		const tool = drawSvgTool({
			validate: () => Promise.reject(new SvgError('The SVG is not valid XML: line 1'))
		});
		const error = await tool.run({ svg: '<svg' }).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(ToolError);
		expect((error as Error).message).toContain('not valid XML: line 1');
		expect((error as Error).message).toContain('board is unchanged');
	});

	it('lets other failures through as they are', async () => {
		const tool = drawSvgTool({
			validate: () => {
				throw new TypeError('boom');
			}
		});
		await expect(tool.run({ svg: SVG })).rejects.toBeInstanceOf(TypeError);
	});

	it('does not validate a bad call', async () => {
		let validated = false;
		const tool = drawSvgTool({ validate: () => void (validated = true) });
		await expect(tool.run({ svg: '' })).rejects.toBeInstanceOf(ToolError);
		expect(validated).toBe(false);
	});

	it('names its activity lines', () => {
		const tool = drawSvgTool({ validate: () => {} });
		expect(tool.label({ svg: SVG })).toBe('Drawing a picture…');
		expect(tool.doneLabel?.({ svg: SVG }, { ok: true })).toBe('Drew a picture on the whiteboard');
	});

	it('replaces the board on a good call and keeps it on a bad one, through the tracker', async () => {
		const sent: [string, JsonValue][] = [];
		const tracker = new ToolCallTracker({
			conversationId: 'c1',
			registry: createRegistry([
				drawSvgTool({
					validate: (s) => {
						if (s.includes('BAD')) throw new SvgError('not valid XML');
					}
				})
			]),
			sinceStart: () => 0,
			sendResult: (id, out) => (sent.push([id, out]), true),
			save: () => Promise.resolve(),
			onChange: () => {}
		});
		const draw = (callId: string, svg: string) => {
			const item = {
				type: 'function_call',
				call_id: callId,
				name: 'draw_svg',
				arguments: JSON.stringify({ svg })
			};
			tracker.handle({
				eventType: 'response.output_item.done',
				event: { type: 'response.output_item.done', item },
				item
			});
			return tracker.settled();
		};
		await draw('c1', SVG);
		expect(sent[0]).toEqual(['c1', expect.objectContaining({ ok: true })]);
		expect(lastDiagram(tracker.list())).toMatchObject({ callId: 'c1', kind: 'svg', source: SVG });
		await draw('c2', 'BAD');
		expect(sent[1][1]).toHaveProperty('error');
		expect(lastDiagram(tracker.list())).toMatchObject({ callId: 'c1', source: SVG });
	});
});
