// A last pass over the SVG that is shown on the whiteboard: the one Mermaid returns (#136) and
// the one the model writes for `draw_svg` (#145). Mermaid's own sanitising keeps http(s) `href`s,
// `<a>` links and CSS `url()`s, and a model's SVG can hold anything at all, any of which can load
// a remote resource or take the user away from a live session. A drawing only needs
// same-document references (`#id`), so everything else goes. Needs a DOM.

/** Elements that load or run something, or link away; never part of a diagram. */
const REMOVE = new Set([
	'script',
	'iframe',
	'object',
	'embed',
	'link',
	'meta',
	'base',
	'video',
	'audio',
	'source',
	'track',
	'img',
	'image',
	'picture',
	'form'
]);
/** Elements a model's drawing may not have either: Mermaid's labels need `foreignObject`, a drawing does not. */
const REMOVE_IN_DRAWING = new Set(['foreignobject']);
const URL_ATTRIBUTES = new Set(['href', 'xlink:href', 'src', 'srcset', 'poster', 'action', 'data']);
/** A CSS `url()` that is not a reference to an id in the same document. */
const EXTERNAL_URL = /url\(\s*(?!['"]?\s*#)[^)]*\)/gi;
const IMPORT = /@import\b[^;]*;?/gi;

function cleanCss(css: string): string {
	return css.replace(IMPORT, '').replace(EXTERNAL_URL, 'none');
}

/**
 * Gives the diagram its natural size. Mermaid sets `width="100%"` and a `max-width`, so the browser
 * scales it to whatever room there is: a wide diagram shrinks until its text is unreadable and a
 * tall one changes size with the layout around it. At natural size the board scrolls instead.
 */
function naturalSize(root: Element) {
	const box = root
		.getAttribute('viewBox')
		?.trim()
		.split(/[\s,]+/)
		.map(Number);
	if (!box || box.length !== 4 || box.some((n) => !Number.isFinite(n))) return;
	const [width, height] = [Math.ceil(box[2]), Math.ceil(box[3])];
	if (width <= 0 || height <= 0) return;
	root.setAttribute('width', String(width));
	root.setAttribute('height', String(height));
	if (root instanceof SVGElement || root instanceof HTMLElement) {
		root.style.removeProperty('max-width');
		if (root.getAttribute('style') === '') root.removeAttribute('style');
	}
}

/** The longest side, in CSS pixels, a model's drawing is shown at: its `viewBox` is only a coordinate system. */
export const DRAWING_SIZE = 720;
/** What a drawing without any usable size is shown at. */
const DEFAULT_DRAWING = { width: 640, height: 400 };

/** A plain pixel number from `width`/`height` (`"300"`, `"300px"`), not `"100%"` or `"20em"`. */
function pixels(value: string | null): number | undefined {
	const m = /^\s*(\d+(?:\.\d+)?)(?:px)?\s*$/.exec(value ?? '');
	return m && Number(m[1]) > 0 ? Number(m[1]) : undefined;
}

/**
 * Sizes a drawing the model wrote. Its `viewBox` says nothing about pixels (`0 0 100 100` would
 * be a speck, `0 0 4000 3000` a wall), so the longest side is made `DRAWING_SIZE`, keeping the
 * proportions. Without a `viewBox` the `width` and `height` become one; without those, the
 * drawing is shown as it comes.
 */
function fitDrawing(root: Element) {
	const box = root
		.getAttribute('viewBox')
		?.trim()
		.split(/[\s,]+/)
		.map(Number);
	let [width, height] = box?.length === 4 ? [box[2], box[3]] : [NaN, NaN];
	if (!(width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height))) {
		width = pixels(root.getAttribute('width')) ?? DEFAULT_DRAWING.width;
		height = pixels(root.getAttribute('height')) ?? DEFAULT_DRAWING.height;
		root.setAttribute('viewBox', `0 0 ${width} ${height}`);
	}
	const scale = DRAWING_SIZE / Math.max(width, height);
	root.setAttribute('width', String(Math.max(1, Math.round(width * scale))));
	root.setAttribute('height', String(Math.max(1, Math.round(height * scale))));
	// A size in the style would win over the attributes above.
	const style = root.getAttribute('style');
	if (style !== null) {
		const kept = style
			.split(';')
			.filter((d) => d.trim() && !/^\s*(?:max-)?(?:width|height)\s*:/i.test(d));
		if (kept.length > 0) root.setAttribute('style', kept.join(';'));
		else root.removeAttribute('style');
	}
}

/**
 * CSS in a model's drawing is only for colours and strokes, so anything that can name a resource
 * in a way the `url()` pattern doesn't see goes: escapes (`\75 rl(` is `url(`), `image-set()`,
 * `src()` and every @-rule. The whole declaration block is dropped, not repaired.
 */
const UNSAFE_DRAWING_CSS = /\\|image-set|\bsrc\s*\(|@/i;
function cleanDrawingCss(css: string, removed?: Set<string>): string {
	const clean = UNSAFE_DRAWING_CSS.test(css) ? '' : cleanCss(css);
	if (clean !== css)
		removed?.add('external or escaped CSS (url(), @-rules, backslashes, image-set)');
	return clean;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

export interface SanitizeOptions {
	/**
	 * What the SVG is. A `diagram` is Mermaid's output, shown at its natural size, labels in
	 * `foreignObject`. A `drawing` is the model's own SVG: shown fitted to the board, no
	 * `foreignObject`, no animation that could point at a URL.
	 */
	kind?: 'diagram' | 'drawing';
	/** Filled with a short name for everything that was taken out, so a caller can say what was refused. */
	removed?: Set<string>;
}

/** What the HTML parser makes of Mermaid's output (its labels are HTML), as a list of elements to clean. */
function parseDiagram(svg: string): { root: Element | null; elements: Element[] } {
	const template = document.createElement('template');
	template.innerHTML = svg;
	return {
		root: template.content.querySelector('svg'),
		elements: [...template.content.querySelectorAll('*')]
	};
}

/**
 * A model's drawing is parsed as XML, the way the `<img>` will parse it: the HTML parser breaks
 * out of the SVG at a stray `<p>` or `<br>` and drops what follows, which the strict check had
 * already let through. Elements outside the SVG namespace are removed; so is a parse error (null).
 */
function parseDrawing(svg: string): { root: Element | null; elements: Element[] } {
	const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
	const root = doc.documentElement;
	if (
		doc.querySelector('parsererror') ||
		root?.localName !== 'svg' ||
		root.namespaceURI !== SVG_NS
	) {
		return { root: null, elements: [] };
	}
	return { root, elements: [root, ...root.querySelectorAll('*')] };
}

export function sanitizeSvg(svg: string, options: SanitizeOptions = {}): string {
	const drawing = options.kind === 'drawing';
	const removed = options.removed;
	const { root, elements } = drawing ? parseDrawing(svg) : parseDiagram(svg);
	if (!root) return '';
	(drawing ? fitDrawing : naturalSize)(root);
	for (const el of elements) {
		if (el !== root && !root.contains(el)) continue; // inside something already removed or unwrapped
		const name = el.localName.toLowerCase();
		if (el !== root && drawing && el.namespaceURI !== SVG_NS) {
			removed?.add('elements outside the SVG namespace (HTML, XHTML)');
			el.remove();
			continue;
		}
		if (REMOVE.has(name) || (drawing && REMOVE_IN_DRAWING.has(name))) {
			removed?.add(`<${name === 'foreignobject' ? 'foreignObject' : name}>`);
			el.remove();
			continue;
		}
		if (drawing && (name === 'animate' || name === 'set')) {
			// `<set attributeName="href" to="https://…">` would put a URL back after the attribute check.
			if (/href|src|action|data|^on/i.test(el.getAttribute('attributeName') ?? '')) {
				removed?.add(`<${name}> on a link attribute`);
				el.remove();
				continue;
			}
		}
		if (name === 'a') {
			// A link keeps its content and loses the way out.
			removed?.add('<a> links');
			el.replaceWith(...el.childNodes);
			continue;
		}
		for (const attr of [...el.attributes]) {
			const attribute = attr.name.toLowerCase();
			// Whatever the prefix (`xlink:href`, `q:href` for any namespace bound to xlink), it is the
			// local name that says what the attribute does.
			const local = (attr.localName || attribute).toLowerCase();
			if (attribute.startsWith('xmlns')) {
				// The serialiser writes the namespaces of an HTML-parsed copy itself; an XML-parsed one
				// needs its declarations, or a prefix in use would be unbound.
				if (!drawing) el.removeAttribute(attr.name);
			} else if (local.startsWith('on')) {
				removed?.add(`${local} event handlers`);
				el.removeAttribute(attr.name);
			} else if (URL_ATTRIBUTES.has(local) && !attr.value.trim().startsWith('#')) {
				removed?.add(`external ${local} references`);
				el.removeAttribute(attr.name);
			} else if (drawing && (local === 'style' || /url\(|\\|image-set/i.test(attr.value))) {
				// Presentation attributes (`fill`, `filter`…) are CSS too, escapes included.
				el.setAttribute(attr.name, cleanDrawingCss(attr.value, removed));
			} else if (!drawing && (local === 'style' || /url\(/i.test(attr.value))) {
				el.setAttribute(attr.name, cleanCss(attr.value));
			}
		}
		if (name === 'style') {
			const css = el.textContent ?? '';
			el.textContent = drawing ? cleanDrawingCss(css, removed) : cleanCss(css);
		}
	}
	// XML, not HTML: an SVG shown as an image is parsed strictly, and HTML serialisation turns the
	// `<br/>` and non-breaking spaces of a label into `<br>` and `&nbsp;`, which break it.
	return new XMLSerializer().serializeToString(root);
}
