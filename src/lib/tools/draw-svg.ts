// draw_svg (#145, #173): the reasoning model draws one SVG picture on the whiteboard: the
// default for every drawing, diagrams and charts too; `draw_mermaid` is only for when the user
// asks for it. The page checks the SVG first and returns the reason as a tool error when it
// can't be used (invalid XML, no viewBox, something external), so the model can fix it and call
// again. A call that passes is stored as a tool call (svg + status) like `draw_mermaid`; the
// board shows the last one of either tool that passed (`lastDiagram` in `whiteboard.ts`).
import { DRAW_SVG } from '#lib/prompts/tools.ts';
import type { JsonValue } from '#lib/store/index.ts';
import { SvgError, SVG_LIMIT, byteLength } from '#lib/whiteboard/svg.ts';
import { isObject, unfence } from '#lib/tools/draw-mermaid.ts';
import { ToolError, type FunctionTool } from '#lib/tools/registry.ts';

export const DRAW_SVG_NAME = 'draw_svg';

export const DRAW_SVG_DEFINITION = {
	type: 'function',
	name: DRAW_SVG_NAME,
	description: DRAW_SVG.description,
	parameters: {
		type: 'object',
		properties: { svg: { type: 'string', description: DRAW_SVG.svgDescription } },
		required: ['svg'],
		additionalProperties: false
	},
	strict: true
};

/** The SVG text from the call's arguments; throws a `ToolError` the model can act on. */
export function parseSvgArgs(args: JsonValue): string {
	const raw = isObject(args) ? args.svg : undefined;
	if (typeof raw !== 'string') throw new ToolError('svg must be a string of SVG text.');
	const svg = unfence(raw.trim());
	if (svg === '') throw new ToolError('svg is empty. Pass the full SVG.');
	if (byteLength(svg) > SVG_LIMIT) {
		throw new ToolError(
			`The SVG is too big (at most ${SVG_LIMIT / 1000} KB). Draw a smaller, simpler one. The board is unchanged.`
		);
	}
	return svg;
}

export function drawSvgTool(deps: {
	/** Throws an `SvgError` with the reason when the SVG can't be used. */
	validate(svg: string): void | Promise<void>;
}): FunctionTool {
	return {
		name: DRAW_SVG_NAME,
		spec: {
			definition: DRAW_SVG_DEFINITION,
			voiceHint: DRAW_SVG.voiceHint,
			backendHint: DRAW_SVG.backendHint
		},
		label: () => 'Drawing a picture…',
		doneLabel: () => 'Drew a picture on the whiteboard',
		async run(args) {
			const svg = parseSvgArgs(args);
			try {
				await deps.validate(svg);
			} catch (e) {
				if (e instanceof SvgError) throw new ToolError(`${DRAW_SVG.invalid} ${e.message}`);
				throw e;
			}
			return { ok: true, next: DRAW_SVG.result };
		}
	};
}
