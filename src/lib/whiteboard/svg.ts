// SVG drawings for the whiteboard (#145). The source is written by the reasoning model, possibly
// steered by a web page, and is shown as an <img> (never inlined, so nothing in it can run).
// This file checks it for the model (`validateSvg`, a tool error it can act on) and turns it
// into the SVG that is shown (`renderSvg`). Both go through `sanitizeSvg`; the page's CSP
// (`img-src`) is the last layer. Needs a DOM.
import { errorText } from '#lib/whiteboard/mermaid.ts';
import { sanitizeSvg } from '#lib/whiteboard/sanitize.ts';

/** Longest SVG accepted, in bytes. A drawing this big is slow to write and to show. */
export const SVG_LIMIT = 200_000;

/** The model's SVG can't be drawn; the message says why and is meant for the model. */
export class SvgError extends Error {
	override name = 'SvgError';
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** The size of `source` in bytes (UTF-8), which is what the limit is about. */
export function byteLength(source: string): number {
	return new TextEncoder().encode(source).length;
}

/**
 * Throws an `SvgError` with the reason when the source is not a plain, self-contained SVG
 * drawing. Strict XML parse first (an `<img>` is parsed strictly, so what passes here draws),
 * then anything the sanitizer would have to remove is refused instead, so the model learns
 * what is not allowed instead of getting a silently different picture.
 */
export function validateSvg(source: string): void {
	if (byteLength(source) > SVG_LIMIT) {
		throw new SvgError(
			`The SVG is too big (at most ${SVG_LIMIT / 1000} KB). Draw a smaller, simpler one.`
		);
	}
	if (/<!DOCTYPE|<!ENTITY/i.test(source)) {
		throw new SvgError('DOCTYPE and entity declarations are not allowed. Start with <svg …>.');
	}
	const doc = new DOMParser().parseFromString(source, 'image/svg+xml');
	const problem = doc.querySelector('parsererror');
	if (problem) {
		throw new SvgError(
			`The SVG is not valid XML: ${errorText(problem.textContent ?? '') || 'parse error'}`
		);
	}
	const root = doc.documentElement;
	if (root.localName !== 'svg' || root.namespaceURI !== SVG_NS) {
		throw new SvgError(
			'The root element must be <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 W H">.'
		);
	}
	const box = (root.getAttribute('viewBox') ?? '')
		.trim()
		.split(/[\s,]+/)
		.map(Number);
	if (box.length !== 4 || box.some((n) => !Number.isFinite(n)) || box[2] <= 0 || box[3] <= 0) {
		throw new SvgError(
			'The <svg> needs a viewBox with a positive width and height, such as viewBox="0 0 400 300".'
		);
	}
	const removed = new Set<string>();
	sanitizeSvg(source, { kind: 'drawing', removed });
	if (removed.size > 0) {
		throw new SvgError(
			`The SVG may not contain ${[...removed].join(', ')}. Use plain shapes, paths and text, with no external resources or links.`
		);
	}
}

/** The SVG to show for a stored source: sanitized and fitted to the board. Throws when it is not an SVG. */
export function renderSvg(source: string): string {
	if (byteLength(source) > SVG_LIMIT) throw new SvgError('The drawing is too big to show.');
	const out = sanitizeSvg(source, { kind: 'drawing' });
	if (!out) throw new SvgError('The drawing is not a valid <svg> document.');
	return out;
}
