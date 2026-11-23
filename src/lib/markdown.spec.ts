import { describe, expect, it } from 'vitest';
import { renderMarkdown, safeHref } from '#lib/markdown.ts';

/** Tags and attributes the renderer may emit; anything else is a bug. */
const ALLOWED_TAG =
	/^<\/?(?:p|br|h[1-6]|ul|ol|li|pre|code|blockquote|table|thead|tbody|tr|th|td|strong|em|del|hr|a|input)(?=[\s>])/;
const ALLOWED_ATTRS =
	/^<a href="https?:\/\/[^"]*"(?: title="[^"]*")? target="_blank" rel="noopener noreferrer">$|^<input (?:checked="" )?disabled="" type="checkbox">$|^<code class="language-[^"]*">$|^<ol start="\d+">$|^<t[hd] align="(?:left|right|center)">$/;

/** Every tag in the output that isn't on the allowlist. */
function disallowedTags(html: string): string[] {
	return [...html.matchAll(/<[!?/]?[a-zA-Z!?][^>]*>?/g)]
		.map((m) => m[0])
		.filter((tag) => {
			if (!ALLOWED_TAG.test(tag)) return true;
			return /^<[a-z0-9]+\s/i.test(tag) && !ALLOWED_ATTRS.test(tag);
		});
}

/** Every <a …> tag in the output. */
function anchors(html: string): string[] {
	return html.match(/<a\s[^>]*>/g) ?? [];
}

describe('renderMarkdown', () => {
	it('renders a GitHub-style issue body', () => {
		const html = renderMarkdown(
			'## Steps\n- [ ] write it\n- [x] plan it\n\n```ts\nconst ok = 1 < 2;\n```\nline one\nline two'
		);
		expect(html).toContain('<h2>Steps</h2>');
		expect(html).toContain('<li><input disabled="" type="checkbox"> write it</li>');
		expect(html).toContain('<li><input checked="" disabled="" type="checkbox"> plan it</li>');
		expect(html).toContain('<pre><code class="language-ts">const ok = 1 &lt; 2;\n</code></pre>');
		expect(html).toContain('<p>line one<br>line two</p>');
	});

	it('renders injected HTML as inert text', () => {
		const html = renderMarkdown(
			'<script>alert(1)</script>\n\nhi <img src=x onerror=alert(1)> <a href="https://x">a</a>\n\n<details><summary>s</summary>\n\nbody\n</details>'
		);
		expect(html).not.toMatch(/<script|<img|<details|<summary/i);
		expect(html).not.toMatch(/<a\s/);
		expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
		expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
	});

	it('escapes text after inline <code>, <kbd>, <pre> and <script> tags', () => {
		// marked stops escaping text after these tags; browsers accept the
		// slash-separated attributes that marked's tag pattern doesn't.
		const payloads = [
			'<code><img/src=x/onerror=alert(1)></code>',
			'<CODE><img/src=x/onerror=alert(1)>',
			'<kbd><svg/onload=alert(1)>',
			'hi <pre>x <iframe/src=javascript:alert(1)>',
			'<script><iframe/srcdoc=x>',
			'# <code> <img/src=x/onerror=1>',
			'*<code>*<img/src=x/onerror=1>',
			'[<code>](https://a.example)<img/src=x/onerror=1>',
			'| <code> |\n|---|\n| <img/src=x/onerror=1> |',
			"_<pre>='<!--"
		];
		for (const payload of payloads) {
			const html = renderMarkdown(payload);
			expect(disallowedTags(html), `${payload} → ${html}`).toEqual([]);
			expect(html).not.toContain('<!--');
		}
	});

	it('emits only allowlisted tags and attributes for mixed hostile input', () => {
		const parts = [
			'<code>',
			'<kbd>',
			'<pre>',
			'<script>',
			'<img/src=x/onerror=1>',
			'<svg/onload=1>',
			'<a href=x>',
			'<!--',
			'"',
			'`',
			'[',
			'](',
			')',
			'![',
			'https://a.example/',
			'javascript:alert(1)',
			'\n',
			'\n\n',
			'- [ ] ',
			'# ',
			'| a |\n|---|\n| ',
			'*',
			'_',
			'\\',
			'&lt;',
			'&#60;',
			'```\n'
		];
		// Deterministic pseudo-random combinations.
		let seed = 12345;
		const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
		for (let i = 0; i < 3000; i++) {
			let source = '';
			const n = 1 + Math.floor(next() * 10);
			for (let j = 0; j < n; j++) source += parts[Math.floor(next() * parts.length)];
			const html = renderMarkdown(source);
			expect(disallowedTags(html), `${JSON.stringify(source)} → ${html}`).toEqual([]);
		}
	});

	it('keeps character references in text and decodes them in link targets', () => {
		const html = renderMarkdown('a &amp; b &copy; 1 < 2 [x](https://a.example/?a=1&amp;b=2)');
		expect(html).toContain('a &amp; b &copy; 1 &lt; 2');
		expect(html).toContain('href="https://a.example/?a=1&amp;b=2"');
		expect(renderMarkdown('[x](java&#115;cript:alert(1))')).toBe('<p>x</p>\n');
	});

	it('keeps line breaks of an HTML block shown as text', () => {
		expect(renderMarkdown('<details>\n<summary>x</summary>\n</details>')).toBe(
			'<p>&lt;details&gt;<br>&lt;summary&gt;x&lt;/summary&gt;<br>&lt;/details&gt;</p>\n'
		);
	});

	it('escapes HTML in table cells and code spans', () => {
		const html = renderMarkdown('`<b>`\n\n| a |\n|---|\n| <i>x</i> |');
		expect(html).toContain('<code>&lt;b&gt;</code>');
		expect(html).toContain('<td>&lt;i&gt;x&lt;/i&gt;</td>');
		expect(html).not.toMatch(/<b>|<i>/);
	});

	it('drops javascript: and other non-http(s) links but keeps their text', () => {
		const html = renderMarkdown(
			[
				'[a](javascript:alert(1))',
				'[b](JaVaScRiPt:alert(1))',
				'[c](<javascript:alert(1)>)',
				'[d](&#106;avascript:alert(1))',
				'<javascript:alert(1)>',
				'[e](data:text/html,<script>alert(1)</script>)',
				'[f](vbscript:msgbox)',
				'[g](/settings)',
				'[h][1]',
				'',
				'[1]: javascript:alert(1)'
			].join(' ')
		);
		expect(anchors(html)).toEqual([]);
		expect(html).not.toMatch(/javascript:alert\(1\)"|href=/i);
		for (const text of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) expect(html).toContain(text);
	});

	it('opens http(s) links in a new tab without opener or referrer', () => {
		const html = renderMarkdown(
			'[docs](https://github.com/o/r "t\\"onmouseover=x") <https://a.example/?q="x"&y=1> www.example.com'
		);
		const links = anchors(html);
		expect(links).toHaveLength(3);
		for (const a of links) {
			expect(a).toContain('target="_blank"');
			expect(a).toContain('rel="noopener noreferrer"');
			expect(a).not.toMatch(/\sonmouseover=/);
		}
		expect(links[0]).toContain('href="https://github.com/o/r"');
		expect(links[0]).toContain('title="t&quot;onmouseover=x"');
		expect(links[1]).toContain('href="https://a.example/?q=%22x%22&amp;y=1"');
		expect(links[2]).toContain('href="http://www.example.com/"');
	});

	it('shows an image inside a link as text, keeping the outer link', () => {
		const html = renderMarkdown(
			'[![build](https://ci.example/badge.svg)](https://ci.example/run) [**![x](https://a.example/p.png)** y](https://b.example/) ![after](https://c.example/i.png)'
		);
		expect(anchors(html)).toEqual([
			'<a href="https://ci.example/run" target="_blank" rel="noopener noreferrer">',
			'<a href="https://b.example/" target="_blank" rel="noopener noreferrer">',
			'<a href="https://c.example/i.png" target="_blank" rel="noopener noreferrer">'
		]);
		expect(html).toContain('>build</a>');
		expect(html).toContain('<strong>x</strong> y</a>');
	});

	it('shows images as links instead of loading them', () => {
		const html = renderMarkdown(
			'![shot <1>](https://x.example/p.png) ![b](data:image/png;base64,AA)'
		);
		expect(html).not.toMatch(/<img/i);
		expect(disallowedTags(html)).toEqual([]);
		expect(anchors(html)).toEqual([
			'<a href="https://x.example/p.png" target="_blank" rel="noopener noreferrer">'
		]);
		expect(html).toContain('shot &lt;1&gt;</a>');
		expect(html).toContain(' b</p>');
	});
});

describe('safeHref', () => {
	it('accepts absolute http(s) URLs only', () => {
		expect(safeHref(' https://github.com/x ')).toBe('https://github.com/x');
		expect(safeHref('HTTP://EXAMPLE.com')).toBe('http://example.com/');
		expect(safeHref('javascript:alert(1)')).toBeNull();
		expect(safeHref('java\tscript:alert(1)')).toBeNull();
		expect(safeHref('mailto:a@b.c')).toBeNull();
		expect(safeHref('//evil.example')).toBeNull();
		expect(safeHref('/relative')).toBeNull();
		expect(safeHref('')).toBeNull();
	});
});
