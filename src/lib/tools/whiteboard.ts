// The whiteboard's tools and what is on the board (#136, #145, #173): `draw_svg` is the default
// for every drawing, diagrams and charts included; `draw_mermaid` is for when the user asks for
// Mermaid by name (or to change a Mermaid diagram). Each successful call from either tool
// replaces the board.
import { redactText } from '#lib/redact.ts';
import type { Settings, ToolCall } from '#lib/store/index.ts';
import { DRAW_MERMAID_NAME, drawMermaidTool, isObject, unfence } from '#lib/tools/draw-mermaid.ts';
import { DRAW_SVG_NAME, drawSvgTool } from '#lib/tools/draw-svg.ts';
import type { FunctionTool } from '#lib/tools/registry.ts';

/** The whiteboard's tools: none when the (effective) setting is off, so no prompt mentions it either. */
export function whiteboardTools(
	settings: Pick<Settings, 'whiteboard'>,
	deps: {
		validateMermaid: Parameters<typeof drawMermaidTool>[0]['validate'];
		validateSvg: Parameters<typeof drawSvgTool>[0]['validate'];
	}
): FunctionTool[] {
	return settings.whiteboard
		? [
				drawSvgTool({ validate: deps.validateSvg }),
				drawMermaidTool({ validate: deps.validateMermaid })
			]
		: [];
}

/** What the whiteboard shows: the last successful call's source. */
export interface Diagram {
	/** The call that drew it; changes with every new drawing. */
	callId: string;
	/** Which tool drew it: Mermaid source or an SVG. */
	kind: 'mermaid' | 'svg';
	source: string;
}

/** The argument that holds the drawing, by tool. */
const SOURCES = [
	{ name: DRAW_MERMAID_NAME, kind: 'mermaid', arg: 'source' },
	{ name: DRAW_SVG_NAME, kind: 'svg', arg: 'svg' }
] as const;

/**
 * What is on the board: the last `draw_mermaid` or `draw_svg` call that succeeded. Calls that
 * failed or are still running (checking the source) don't touch the board. Stored data is
 * re-checked, since it comes back from the database.
 */
export function lastDiagram(calls: readonly ToolCall[]): Diagram | undefined {
	for (let i = calls.length - 1; i >= 0; i--) {
		const call = calls[i];
		if (call.status !== 'done') continue;
		const tool = SOURCES.find((t) => t.name === call.name);
		if (!tool) continue;
		const source = isObject(call.args) ? call.args[tool.arg] : undefined;
		if (typeof source === 'string' && source.trim() !== '') {
			// Redacted like every other text the page shows: the stored arguments are kept as sent.
			return {
				callId: call.callId,
				kind: tool.kind,
				source: redactText(unfence(source.trim()))
			};
		}
	}
	return undefined;
}
