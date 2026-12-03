// A last pass over the SVG Mermaid returns, before it is shown (#136). Mermaid's
// own sanitising keeps http(s) `href`s, `<a>` links and CSS `url()`s, any of which can load
// a remote resource or take the user away from a live session. The diagram only needs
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

export function sanitizeSvg(svg: string): string {
	const template = document.createElement('template');
	template.innerHTML = svg;
	const root = template.content.querySelector('svg');
	if (root) naturalSize(root);
	for (const el of [...template.content.querySelectorAll('*')]) {
		const name = el.localName.toLowerCase();
		if (REMOVE.has(name)) {
			el.remove();
			continue;
		}
		if (name === 'a') {
			// A link keeps its content and loses the way out.
			el.replaceWith(...el.childNodes);
			continue;
		}
		for (const attr of [...el.attributes]) {
			const attribute = attr.name.toLowerCase();
			// The serialiser writes the namespaces itself; the parsed copies would be written twice.
			if (attribute.startsWith('xmlns')) el.removeAttribute(attr.name);
			else if (attribute.startsWith('on')) el.removeAttribute(attr.name);
			else if (URL_ATTRIBUTES.has(attribute) && !attr.value.trim().startsWith('#')) {
				el.removeAttribute(attr.name);
			} else if (attribute === 'style' || /url\(/i.test(attr.value)) {
				el.setAttribute(attr.name, cleanCss(attr.value));
			}
		}
		if (name === 'style') el.textContent = cleanCss(el.textContent ?? '');
	}
	// XML, not HTML: an SVG shown as an image is parsed strictly, and HTML serialisation turns the
	// `<br/>` and non-breaking spaces of a label into `<br>` and `&nbsp;`, which break it.
	return root ? new XMLSerializer().serializeToString(root) : '';
}
