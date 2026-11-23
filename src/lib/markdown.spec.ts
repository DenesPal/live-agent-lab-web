import { describe, expect, it } from 'vitest';
import { renderMarkdown, safeHref } from '#lib/markdown.ts';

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

	it('shows images as links instead of loading them', () => {
		const html = renderMarkdown(
			'![shot <1>](https://x.example/p.png) ![b](data:image/png;base64,AA)'
		);
		expect(html).not.toMatch(/<img/i);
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
