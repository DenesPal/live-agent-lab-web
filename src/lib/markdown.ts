/**
 * Markdown → HTML for model-written text (issue draft bodies, #32).
 *
 * The renderer never emits raw HTML from its input: HTML blocks and inline
 * tags are shown as escaped text, all text is escaped here (marked passes
 * text after an inline `<code>`, `<kbd>`, `<pre>` or `<script>` tag through
 * unescaped), links keep only absolute http(s) targets and open in a new
 * tab, and images render as links (no remote image loads from model
 * output). Everything else (headings, lists, task-list checkboxes, code,
 * tables, quotes) uses marked's GFM renderer, which escapes code.
 */
import { Marked, type RendererObject } from 'marked';

const ESCAPES: Record<string, string> = {
	'&': '&amp;',
	'<': '&lt;',
	'>': '&gt;',
	'"': '&quot;',
	"'": '&#39;'
};

/** Escapes for text and attribute values. */
export function escapeHtml(text: string): string {
	return text.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);
}

/**
 * Escapes text content but keeps character references the author wrote
 * (`&amp;`, `&#60;`), as marked does. A reference can't start markup.
 */
function escapeText(text: string): string {
	return text.replace(
		/[<>"']|&(?!(?:#\d{1,7}|#[Xx][\da-fA-F]{1,6}|\w+);)/g,
		(c) => ESCAPES[c] ?? c
	);
}

const NAMED_REFS: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Decodes numeric and the basic named character references in a link target. */
function decodeRefs(text: string): string {
	return text.replace(
		/&(?:#(\d{1,7})|#[Xx]([\da-fA-F]{1,6})|(\w+));/g,
		(ref: string, dec?: string, hex?: string, name?: string) => {
			if (name !== undefined) return NAMED_REFS[name] ?? ref;
			const code = dec !== undefined ? Number(dec) : parseInt(hex ?? '', 16);
			return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ref;
		}
	);
}

/** The normalised URL if it is an absolute http(s) URL, otherwise null. */
export function safeHref(href: string): string | null {
	let url: URL;
	try {
		url = new URL(href.trim());
	} catch {
		return null;
	}
	return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
}

function anchor(href: string, title: string | null | undefined, inner: string): string {
	const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
	return `<a href="${escapeHtml(href)}"${titleAttr} target="_blank" rel="noopener noreferrer">${inner}</a>`;
}

// Depth of link labels being rendered: an image inside a link label shows
// as its alt text, so the outer link isn't split by a nested anchor.
let linkDepth = 0;

// Overrides as a plain object: marked copies own properties of `renderer`,
// so a subclass's prototype methods would be ignored.
const safeRenderer: RendererObject = {
	text(token) {
		if (token.type === 'text' && token.tokens) return this.parser.parseInline(token.tokens);
		return escapeText(token.text);
	},
	html({ text, block }) {
		// Show the tag as text. A block stays a block (with its line breaks)
		// so it doesn't run into the next paragraph.
		if (!block) return escapeText(text);
		return `<p>${escapeText(text.trim()).replace(/\n/g, '<br>')}</p>\n`;
	},
	link({ href, title, tokens, autolink }) {
		linkDepth++;
		let inner: string;
		try {
			inner = this.parser.parseInline(tokens);
		} finally {
			linkDepth--;
		}
		const safe = safeHref(autolink ? href : decodeRefs(href));
		return safe ? anchor(safe, title, inner) : inner;
	},
	image({ href, title, tokens }) {
		const alt = this.parser.parseInline(tokens, this.parser.textRenderer);
		const label = escapeText(alt || 'image');
		if (linkDepth > 0) return label;
		const safe = safeHref(decodeRefs(href));
		return safe ? anchor(safe, title, label) : label;
	}
};

const marked = new Marked({
	gfm: true,
	// GitHub issue bodies keep single line breaks.
	breaks: true,
	async: false,
	renderer: safeRenderer
});

export function renderMarkdown(source: string): string {
	return marked.parse(source, { async: false });
}
