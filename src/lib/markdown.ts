/**
 * Markdown → HTML for model-written text (issue draft bodies, #32).
 *
 * The renderer never emits raw HTML from its input: HTML blocks and inline
 * tags are shown as escaped text, links keep only absolute http(s) targets
 * and open in a new tab, and images render as links (no remote image loads
 * from model output). Everything else (headings, lists, task-list
 * checkboxes, code, tables, quotes) uses marked's GFM renderer, which
 * escapes text and code.
 */
import { Marked, type RendererObject } from 'marked';

const ESCAPES: Record<string, string> = {
	'&': '&amp;',
	'<': '&lt;',
	'>': '&gt;',
	'"': '&quot;',
	"'": '&#39;'
};

export function escapeHtml(text: string): string {
	return text.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);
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

// Overrides as a plain object: marked copies own properties of `renderer`,
// so a subclass's prototype methods would be ignored.
const safeRenderer: RendererObject = {
	html({ text, block }) {
		// Show the tag as text. A block stays a block so it doesn't run into
		// the next paragraph.
		return block ? `<p>${escapeHtml(text.trim())}</p>\n` : escapeHtml(text);
	},
	link({ href, title, tokens }) {
		const inner = this.parser.parseInline(tokens);
		const safe = safeHref(href);
		return safe ? anchor(safe, title, inner) : inner;
	},
	image({ href, title, text }) {
		const label = escapeHtml(text || 'image');
		const safe = safeHref(href);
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
