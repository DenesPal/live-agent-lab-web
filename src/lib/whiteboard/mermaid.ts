// Mermaid for the whiteboard (#136). The library is large, so it is loaded with a
// dynamic import() on first use and never ends up in the main bundle. Everything
// here runs in the browser: the model's source is checked with `mermaid.parse`
// and drawn with `mermaid.render` at `securityLevel: 'strict'`, because the
// source is model output and may be built from web pages.
import { redactText } from '#lib/redact.ts';
import { forbiddenInDiagram } from '#lib/whiteboard/guard.ts';
import { sanitizeSvg } from '#lib/whiteboard/sanitize.ts';

/** The part of Mermaid's API the whiteboard uses. */
export interface MermaidApi {
	initialize(config: Record<string, unknown>): void;
	parse(source: string): Promise<unknown>;
	render(id: string, source: string): Promise<{ svg: string }>;
}

/** Longest Mermaid error shown or sent back to the model, in characters. */
export const ERROR_LIMIT = 600;

let loading: Promise<MermaidApi> | undefined;

/** Loads Mermaid once; a failed load (offline, blocked) is tried again on the next call. */
export function loadMermaid(): Promise<MermaidApi> {
	loading ??= import('mermaid')
		.then((m): MermaidApi => {
			// Once, before anything is parsed: a check must not touch the theme of a draw.
			configure(m.default, 'light');
			return m.default;
		})
		.catch((e: unknown) => {
			loading = undefined;
			throw new MermaidUnavailableError(errorText(e));
		});
	return loading;
}

/** The library could not be loaded: not the model's fault, so a retry may work. */
export class MermaidUnavailableError extends Error {
	override name = 'MermaidUnavailableError';
}

/** A Mermaid message as one trimmed, redacted, bounded piece of text. */
export function errorText(e: unknown): string {
	const raw = e instanceof Error ? e.message : typeof e === 'string' ? e : JSON.stringify(e);
	const text = redactText(raw ?? '').trim();
	return text.length <= ERROR_LIMIT ? text : `${text.slice(0, ERROR_LIMIT - 1).trimEnd()}…`;
}

/** The theme Mermaid draws with. */
export type DiagramTheme = 'light' | 'dark';

/**
 * Mermaid's global config, set before every render so a theme change applies. Kept
 * in one place so `securityLevel` can't drift: a `%%{init}%%` directive in the
 * source cannot override it either (it is one of Mermaid's secure keys).
 */
function configure(mermaid: MermaidApi, theme: DiagramTheme) {
	mermaid.initialize({
		startOnLoad: false,
		securityLevel: 'strict',
		theme: theme === 'dark' ? 'dark' : 'default'
	});
}

/** Throws the parser's message (trimmed) when the source is not valid Mermaid. */
export async function validateMermaid(source: string): Promise<void> {
	const mermaid = await loadMermaid();
	try {
		await mermaid.parse(source);
	} catch (e) {
		throw new MermaidSyntaxError(errorText(e) || 'The diagram has a syntax error.');
	}
}

export class MermaidSyntaxError extends Error {
	override name = 'MermaidSyntaxError';
}

let counter = 0;

/** The SVG for a source that already passed `validateMermaid`, stripped of anything that loads or links. */
export async function renderMermaid(source: string, theme: DiagramTheme): Promise<string> {
	const forbidden = forbiddenInDiagram(source);
	if (forbidden) throw new Error(forbidden);
	const mermaid = await loadMermaid();
	configure(mermaid, theme);
	const id = `whiteboard-diagram-${++counter}`;
	try {
		return sanitizeSvg((await mermaid.render(id, source)).svg);
	} catch (e) {
		// Mermaid can leave its scratch element in the page when a render fails.
		document.getElementById(`d${id}`)?.remove();
		throw new Error(errorText(e) || 'The diagram could not be drawn.', { cause: e });
	}
}
