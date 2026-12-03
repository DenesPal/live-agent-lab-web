import { describe, expect, it } from 'vitest';
import { renderSvg, SVG_LIMIT, SvgError, validateSvg } from '#lib/whiteboard/svg.ts';

const svg = (inner: string, attrs = 'viewBox="0 0 400 300"') =>
	`<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${inner}</svg>`;
const GOOD = svg(
	'<defs><marker id="m"><path d="M0 0"/></marker></defs><rect width="10" height="10" fill="#369" stroke="url(#m)"/><text x="5" y="5" font-size="14">Cell</text><use href="#m"/>'
);

describe('validateSvg', () => {
	it('accepts a plain drawing with shapes, text and same-document references', () => {
		expect(() => validateSvg(GOOD)).not.toThrow();
		expect(() => validateSvg(`<?xml version="1.0"?>\n${GOOD}`)).not.toThrow();
	});

	it('returns the XML parse error, for the model to fix', () => {
		for (const bad of [
			'<svg viewBox="0 0 1 1"><g></svg>',
			'just text',
			svg('<text>a & b</text>')
		]) {
			const error = (() => {
				try {
					validateSvg(bad);
				} catch (e) {
					return e;
				}
			})();
			expect(error).toBeInstanceOf(SvgError);
			expect((error as Error).message).toMatch(/not valid XML/);
		}
	});

	it('wants an svg root in the SVG namespace, with a viewBox', () => {
		expect(() => validateSvg('<html xmlns="http://www.w3.org/1999/xhtml"></html>')).toThrow(
			/root element/
		);
		expect(() => validateSvg('<svg viewBox="0 0 1 1"><g/></svg>')).toThrow(/root element/);
		expect(() => validateSvg(svg('<g/>', 'width="100" height="100"'))).toThrow(/viewBox/);
		expect(() => validateSvg(svg('<g/>', 'viewBox="oops"'))).toThrow(/viewBox/);
		expect(() => validateSvg(svg('<g/>', 'viewBox="0 0 0 0"'))).toThrow(/positive/);
		expect(() => validateSvg(svg('<g/>', 'viewBox="0 0 1.2.3 4"'))).toThrow(/viewBox/);
		expect(() => validateSvg(svg('<g/>', 'viewBox="0,0,50.5,20"'))).not.toThrow();
	});

	it('refuses scripts, event handlers, foreignObject and other things that run or load', () => {
		const refused: [string, RegExp][] = [
			['<script>alert(1)</script>', /<script>/],
			['<rect onclick="alert(1)"/>', /onclick/],
			['<rect onload="x()"/>', /onload/],
			[
				'<foreignObject><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject>',
				/foreignObject/
			],
			['<iframe src="https://evil.example"/>', /<iframe>/],
			['<image href="https://evil.example/x.png" width="4" height="4"/>', /<image>/],
			['<image href="data:image/png;base64,AAAA" width="4" height="4"/>', /<image>/],
			['<use href="https://evil.example/s.svg#a"/>', /external href/],
			[
				'<use xlink:href="javascript:alert(1)" xmlns:xlink="http://www.w3.org/1999/xlink"/>',
				/external href/
			],
			['<a href="https://evil.example"><text>go</text></a>', /<a> links/],
			['<rect style="fill:url(https://evil.example/f)"/>', /CSS/],
			['<rect fill="url(//evil.example/f)"/>', /CSS/],
			['<style>@import url(https://evil.example/a.css);</style>', /CSS/],
			["<style>rect{fill:url('https://evil.example')}</style>", /CSS/],
			['<set attributeName="href" to="https://evil.example"/>', /link attribute/],
			// Any prefix bound to the xlink namespace, not just `xlink:`.
			[
				'<use q:href="https://evil.example/x.svg#a" xmlns:q="http://www.w3.org/1999/xlink"/>',
				/external href/
			],
			// CSS escapes and image-set(), which the url() pattern does not see.
			['<rect style="fill:\\75 rl(https://evil.example/a)"/>', /CSS/],
			['<rect fill="\\75 rl(https://evil.example/a)"/>', /CSS/],
			['<style>rect{background:image-set("https://evil.example/a.png" 1x)}</style>', /CSS/],
			['<style>@font-face{font-family:x}</style>', /CSS/],
			// HTML inside the drawing.
			['<div xmlns="http://www.w3.org/1999/xhtml">x</div>', /outside the SVG namespace/]
		];
		for (const [inner, why] of refused) {
			expect(() => validateSvg(svg(inner)), inner).toThrow(why);
			expect(() => validateSvg(svg(inner)), inner).toThrow(/external resources or links/);
		}
	});

	it('refuses a DOCTYPE or entity declaration (entity expansion)', () => {
		const bomb = `<!DOCTYPE svg [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;">]>${GOOD}`;
		expect(() => validateSvg(bomb)).toThrow(/DOCTYPE/);
	});

	it('refuses oversized input', () => {
		const big = svg(`<text>${'x'.repeat(SVG_LIMIT)}</text>`);
		expect(() => validateSvg(big)).toThrow(/too big/);
		// Just under the limit is fine.
		const ok = svg(`<text>${'x'.repeat(SVG_LIMIT - 200)}</text>`);
		expect(() => validateSvg(ok)).not.toThrow();
	});
});

describe('renderSvg', () => {
	it('returns well-formed XML sized to the board, keeping the drawing', () => {
		const out = renderSvg(GOOD);
		const parsed = new DOMParser().parseFromString(out, 'image/svg+xml');
		expect(parsed.querySelector('parsererror')).toBeNull();
		expect(out).toContain('Cell');
		expect(out).toContain('stroke="url(#m)"');
		// 400 x 300 fitted to 720 on the long side.
		expect(out).toContain('width="720"');
		expect(out).toContain('height="540"');
	});

	it('strips what a stored (never validated) drawing may hold', () => {
		const out = renderSvg(
			svg(
				'<script>alert(1)</script><foreignObject><p>x</p></foreignObject><rect onclick="a()" href="https://evil.example"/><text>kept</text>'
			)
		);
		expect(out).not.toMatch(/script|foreignObject|onclick|evil\.example/i);
		expect(out).toContain('kept');
	});

	it('parses the drawing as the image will, so an HTML-looking tag does not cut it off (HTML parser did)', () => {
		const out = renderSvg(svg('<rect/><p>hi</p><circle r="2"/><br/><text>after</text>'));
		expect(out).toContain('<circle');
		expect(out).toContain('after');
	});

	it('keeps a namespace prefix in use declared, so the image still parses', () => {
		const out = renderSvg(
			svg('<use xlink:href="#m" xmlns:xlink="http://www.w3.org/1999/xlink"/><rect id="m"/>')
		);
		expect(
			new DOMParser().parseFromString(out, 'image/svg+xml').querySelector('parsererror')
		).toBeNull();
		const bad = renderSvg(
			svg('<use q:href="https://evil.example/x.svg#a" xmlns:q="http://www.w3.org/1999/xlink"/>')
		);
		expect(bad).not.toContain('evil.example');
		expect(
			new DOMParser().parseFromString(bad, 'image/svg+xml').querySelector('parsererror')
		).toBeNull();
	});

	it('gives up on source without an svg or beyond the limit', () => {
		expect(() => renderSvg('<p>no drawing</p>')).toThrow(SvgError);
		expect(() => renderSvg(svg('x'.repeat(SVG_LIMIT)))).toThrow(/too big/);
	});
});
