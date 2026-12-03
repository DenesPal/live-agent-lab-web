import { describe, expect, it } from 'vitest';
import { sanitizeSvg } from '#lib/whiteboard/sanitize.ts';

const wrap = (inner: string) =>
	`<svg xmlns="http://www.w3.org/2000/svg" id="d1" viewBox="0 0 10 10">${inner}</svg>`;

describe('sanitizeSvg', () => {
	it('keeps a normal diagram, with its marker and gradient references', () => {
		const svg = wrap(
			'<defs><marker id="m"><path d="M0 0"></path></marker></defs><g class="node"><rect width="4" height="4" style="fill:#ececff;stroke:#9370db"></rect><text>Hello</text></g><path marker-end="url(#m)" d="M1 1"></path><use href="#m"></use>'
		);
		const out = sanitizeSvg(svg);
		expect(out).toContain('<text>Hello</text>');
		expect(out).toContain('marker-end="url(#m)"');
		expect(out).toContain('href="#m"');
		expect(out).toContain('fill:#ececff');
	});

	it('gives the diagram its natural size instead of 100% of whatever room there is', () => {
		const out = sanitizeSvg(
			'<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="4 4 168.5 1296" style="max-width: 168.5px;" id="d1"><text>x</text></svg>'
		);
		expect(out).toContain('width="169"');
		expect(out).toContain('height="1296"');
		expect(out).not.toMatch(/max-width|100%/);
		// No usable viewBox: left as Mermaid made it.
		expect(sanitizeSvg('<svg width="100%" viewBox="oops"><text>x</text></svg>')).toContain(
			'width="100%"'
		);
	});

	it('returns well-formed XML, so the browser can load it as an image', () => {
		const out = sanitizeSvg(
			wrap(
				'<foreignObject width="50" height="20"><div xmlns="http://www.w3.org/1999/xhtml"><span>a<br/>b\u00a0c</span></div></foreignObject>'
			)
		);
		const parsed = new DOMParser().parseFromString(out, 'image/svg+xml');
		expect(parsed.querySelector('parsererror')).toBeNull();
		expect(parsed.querySelector('br')).not.toBeNull();
		expect(out).not.toContain('&nbsp;');
	});

	it('removes images, so nothing is fetched', () => {
		const out = sanitizeSvg(
			wrap(
				'<image href="https://evil.example/?m=secret" width="4"></image><foreignObject><img src="https://evil.example/x.png"><div>label</div></foreignObject>'
			)
		);
		expect(out).not.toMatch(/evil\.example|<image|<img/i);
		expect(out).toContain('label');
	});

	it('drops external references from any attribute, keeping only same-document ones', () => {
		const out = sanitizeSvg(
			wrap(
				'<use xlink:href="https://evil.example/#x"></use><rect href="//evil.example"></rect><rect data="https://evil.example"></rect><circle onclick="alert(1)" onload="x()"></circle>'
			)
		);
		expect(out).not.toMatch(/evil\.example|onclick|onload|alert/);
	});

	it('unwraps links but keeps what is inside them', () => {
		const out = sanitizeSvg(
			wrap(
				'<a xlink:href="https://evil.example" target="_self"><rect width="1" height="1"></rect><text>Go</text></a>'
			)
		);
		expect(out).not.toMatch(/<a[\s>]|evil\.example/);
		expect(out).toContain('<text>Go</text>');
		expect(out).toContain('<rect');
	});

	it('neutralises CSS that loads from another site, in style tags and attributes', () => {
		const out = sanitizeSvg(
			wrap(
				'<style>@import "https://evil.example/a.css"; @import url(https://evil.example/b.css); #d1{background:url(https://evil.example/?m=secret)} .a{fill:url(#g)}</style><rect style="background:url(\'//evil.example/x\')" fill="url(https://evil.example/f)"></rect>'
			)
		);
		expect(out).not.toMatch(/evil\.example|@import/);
		expect(out).toContain('url(#g)');
	});

	it('removes scripts, frames, forms and other loaders', () => {
		const out = sanitizeSvg(
			wrap(
				'<script>alert(1)</script><foreignObject><iframe src="https://evil.example"></iframe><form action="https://evil.example"><input></form><video src="x"></video></foreignObject><text>kept</text>'
			)
		);
		expect(out).not.toMatch(/script|iframe|<form|video|evil\.example/i);
		expect(out).toContain('kept');
	});
});
