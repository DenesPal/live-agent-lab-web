// draw_mermaid (#136): the reasoning model draws one Mermaid diagram on the
// whiteboard. The page checks the source first and returns the parser's message
// on a syntax error, so the model can fix it and call again. A call that passes
// is stored as a tool call (source + status); the Whiteboard tab shows the last
// one that passed, so each good call replaces the board and a bad one leaves it.
import { DRAW_MERMAID } from '#lib/prompts/tools.ts';
import { redactText } from '#lib/redact.ts';
import type { JsonValue, Settings, ToolCall } from '#lib/store/index.ts';
import { forbiddenInDiagram } from '#lib/whiteboard/guard.ts';
import { MermaidSyntaxError, MermaidUnavailableError } from '#lib/whiteboard/mermaid.ts';
import { ToolError, type FunctionTool } from '#lib/tools/registry.ts';

export const DRAW_MERMAID_NAME = 'draw_mermaid';

/** Longest source accepted, in characters. A diagram this big is unreadable anyway. */
export const SOURCE_LIMIT = 20_000;

export const DRAW_MERMAID_DEFINITION = {
	type: 'function',
	name: DRAW_MERMAID_NAME,
	description: DRAW_MERMAID.description,
	parameters: {
		type: 'object',
		properties: { source: { type: 'string', description: DRAW_MERMAID.sourceDescription } },
		required: ['source'],
		additionalProperties: false
	},
	strict: true
};

const isObject = (v: unknown): v is Record<string, unknown> =>
	v !== null && typeof v === 'object' && !Array.isArray(v);

/** The source without a Markdown fence around it, which models add out of habit. */
function unfence(text: string): string {
	const m = /^```[\w-]*[ \t]*\r?\n([\s\S]*?)\r?\n?```$/.exec(text);
	return m ? m[1].trim() : text;
}

/** The Mermaid source from the call's arguments; throws a `ToolError` the model can act on. */
export function parseDrawArgs(args: JsonValue): string {
	const raw = isObject(args) ? args.source : undefined;
	if (typeof raw !== 'string') throw new ToolError('source must be a string of Mermaid text.');
	const source = unfence(raw.trim());
	if (source === '') throw new ToolError('source is empty. Pass the full Mermaid source.');
	if (source.length > SOURCE_LIMIT) {
		throw new ToolError(
			`The diagram is too big (${source.length} characters, at most ${SOURCE_LIMIT}). Draw a smaller one.`
		);
	}
	const forbidden = forbiddenInDiagram(source);
	if (forbidden) throw new ToolError(`${forbidden} The board is unchanged.`);
	return source;
}

export function drawMermaidTool(deps: {
	/** Resolves when the source is valid Mermaid; throws `MermaidSyntaxError` with the parser's message when not. */
	validate(source: string): Promise<void>;
}): FunctionTool {
	return {
		name: DRAW_MERMAID_NAME,
		spec: {
			definition: DRAW_MERMAID_DEFINITION,
			voiceHint: DRAW_MERMAID.voiceHint,
			backendHint: DRAW_MERMAID.backendHint
		},
		label: () => 'Drawing a diagram…',
		doneLabel: () => 'Drew a diagram on the whiteboard',
		async run(args) {
			const source = parseDrawArgs(args);
			try {
				await deps.validate(source);
			} catch (e) {
				if (e instanceof MermaidSyntaxError) {
					throw new ToolError(`${DRAW_MERMAID.syntaxError} ${e.message}`);
				}
				if (e instanceof MermaidUnavailableError) {
					throw new ToolError(`${DRAW_MERMAID.unavailable} (${e.message})`);
				}
				throw e;
			}
			return { ok: true, next: DRAW_MERMAID.result };
		}
	};
}

/** The whiteboard's tools: none when the (effective) setting is off, so no prompt mentions it either. */
export function whiteboardTools(
	settings: Pick<Settings, 'whiteboard'>,
	deps: Parameters<typeof drawMermaidTool>[0]
): FunctionTool[] {
	return settings.whiteboard ? [drawMermaidTool(deps)] : [];
}

/** What the whiteboard shows: the last successful call's source. */
export interface Diagram {
	/** The call that drew it; changes with every new diagram. */
	callId: string;
	source: string;
}

/**
 * The diagram on the board: the last `draw_mermaid` call that succeeded. Calls that
 * failed or are still running (checking the source) don't touch the board. Stored
 * data is re-checked, since it comes back from the database.
 */
export function lastDiagram(calls: readonly ToolCall[]): Diagram | undefined {
	for (let i = calls.length - 1; i >= 0; i--) {
		const call = calls[i];
		if (call.name !== DRAW_MERMAID_NAME || call.status !== 'done') continue;
		const source = isObject(call.args) ? call.args.source : undefined;
		if (typeof source === 'string' && source.trim() !== '') {
			// Redacted like every other text the page shows: the stored arguments are kept as sent.
			return { callId: call.callId, source: redactText(unfence(source.trim())) };
		}
	}
	return undefined;
}
