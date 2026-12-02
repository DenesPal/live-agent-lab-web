// What a diagram may not contain (#136). The source is model output, possibly steered by a
// web page, and Mermaid's `securityLevel: 'strict'` does not stop a diagram from loading a
// remote resource or leaving the page: an `img:` shape, a CSS `url()` in a `themeCSS`
// directive and a `click … href` link all survive it. Anything that fetches or navigates
// needs a URL, a directive or frontmatter (config), or a node with image data, so those are
// refused before Mermaid sees the source. `sanitizeSvg` and the page's CSP (`img-src`) are
// the second and third layer.

const RULES: { test: RegExp; reason: string }[] = [
	{
		test: /%%\s*\{/,
		reason: 'Directives (%%{ … }%%) are not allowed. Draw without configuration.'
	},
	{
		test: /^\s*---\s*$/m,
		reason: 'Frontmatter (--- … ---) is not allowed. Start with the diagram type.'
	},
	{
		test: /@\{(?:[^}"]|"[^"]*")*\b(img|icon)\s*:/i,
		reason: 'Images and icons are not allowed. Use text labels and shapes only.'
	},
	{
		test: /\/\/|\\\\|\burl\s*\(|\bhref\b|(^|;)\s*click\s+\S+\s+("|call\b)/im,
		reason:
			'URLs and links are not allowed in a diagram (no "//", url(), href or click). Name things in plain words.'
	}
];

/** Why the source can't be drawn, or undefined when it can. */
export function forbiddenInDiagram(source: string): string | undefined {
	return RULES.find((r) => r.test.test(source))?.reason;
}
