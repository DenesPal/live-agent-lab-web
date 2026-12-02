import { describe, expect, it } from 'vitest';
import { forbiddenInDiagram } from '#lib/whiteboard/guard.ts';

describe('forbiddenInDiagram', () => {
	it('lets ordinary diagrams through', () => {
		for (const source of [
			'flowchart TD\n  A[Start] --> B{Ok?}\n  B -->|yes| C[Done]\n  A --- C',
			'sequenceDiagram\n  User->>App: Hello\n  App-->>User: Hi',
			'flowchart LR\n  A@{ shape: cyl, label: "Database" } --> B',
			'stateDiagram-v2\n  [*] --> Idle\n  Idle --> Busy : go',
			'flowchart TD\n  A["Costs 50% more"] --> B[Link text and click handling]',
			'flowchart TD\n  callback --> handler\n  link --> click',
			'flowchart TD\n  A@{ shape: rect, label: "src folder, icon set" } --> B'
		]) {
			expect(forbiddenInDiagram(source)).toBeUndefined();
		}
	});

	it('refuses init directives and frontmatter, which can set CSS and config', () => {
		expect(
			forbiddenInDiagram('%%{init: {"themeCSS": "svg{color:red}"}}%%\nflowchart TD\n A-->B')
		).toMatch(/Directives/);
		expect(forbiddenInDiagram('%% {init: {}}%%\nflowchart TD\n A-->B')).toMatch(/Directives/);
		expect(forbiddenInDiagram('---\nconfig:\n  theme: dark\n---\nflowchart TD\n A-->B')).toMatch(
			/Frontmatter/
		);
	});

	it('refuses image and icon nodes', () => {
		expect(forbiddenInDiagram('flowchart TD\n  A@{ img: "x.png", label: "L" } --> B')).toMatch(
			/Images/
		);
		expect(forbiddenInDiagram('flowchart TD\n  A@{ icon: "fa:user" } --> B')).toMatch(/Images/);
		// A "}" inside an earlier quoted value doesn't end the search.
		expect(forbiddenInDiagram('flowchart TD\n  A@{ label: "}", img: "x.png" } --> B')).toMatch(
			/Images/
		);
	});

	it('refuses anything that carries a URL or a link', () => {
		for (const source of [
			'flowchart TD\n  A["see https://evil.example/?q=1"] --> B',
			'flowchart TD\n  A@{ label: "x" }\n  click A "https://evil.example"',
			'flowchart TD\n  A --> B\n  click A href "/other"',
			'flowchart TD\n  A --> B\n  classDef c fill:url(#a)',
			'flowchart TD\n  A["protocol-relative //evil.example"] --> B',
			'flowchart TD\n  A-->B; click B "x" _self',
			'flowchart TD\n  A["https:\\\\evil.example"] --> B'
		]) {
			expect(forbiddenInDiagram(source), source).toMatch(/URLs and links/);
		}
	});
});
