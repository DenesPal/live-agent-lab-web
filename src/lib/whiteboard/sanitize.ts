// A last pass over the SVG Mermaid returns, before it is put in the page (#136). Mermaid's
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

export function sanitizeSvg(svg: string): string {
	const template = document.createElement('template');
	template.innerHTML = svg;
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
			if (attribute.startsWith('on')) el.removeAttribute(attr.name);
			else if (URL_ATTRIBUTES.has(attribute) && !attr.value.trim().startsWith('#')) {
				el.removeAttribute(attr.name);
			} else if (attribute === 'style' || /url\(/i.test(attr.value)) {
				el.setAttribute(attr.name, cleanCss(attr.value));
			}
		}
		if (name === 'style') el.textContent = cleanCss(el.textContent ?? '');
	}
	return template.innerHTML;
}
