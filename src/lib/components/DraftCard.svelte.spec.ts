import { render } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import type { IssueDraft } from '#lib/store/index.ts';
import DraftCard from './DraftCard.svelte';

function draft(body: string): IssueDraft {
	return {
		conversationId: 'c1',
		id: 'D1',
		repo: 'o/r',
		title: 'Add export',
		body,
		labels: [],
		status: 'draft',
		atMs: 0
	};
}

describe('DraftCard', () => {
	it('renders the body as markdown', () => {
		const { container } = render(DraftCard, {
			draft: draft('## Steps\n- [ ] one\n- [x] two\n\n```ts\nconst a = 1;\n```')
		});
		const body = container.querySelector('.body');
		expect(body?.querySelector('h2')?.textContent).toBe('Steps');
		expect(body?.querySelectorAll('input[type="checkbox"]')).toHaveLength(2);
		expect(body?.querySelector('pre code')?.textContent).toBe('const a = 1;\n');
	});

	it('keeps a linked image as one link to the outer target', () => {
		const { container } = render(DraftCard, {
			draft: draft('[![build](https://ci.example/badge.svg)](https://ci.example/run)')
		});
		const links = [...container.querySelectorAll('.body a')];
		expect(links.map((a) => [a.getAttribute('href'), a.textContent])).toEqual([
			['https://ci.example/run', 'build']
		]);
	});

	it('keeps injected markup inert in the DOM', () => {
		const { container } = render(DraftCard, {
			draft: draft(
				'<script>alert(1)</script>\n\n<code><img/src=x/onerror=alert(1)></code> [x](javascript:alert(1)) [ok](https://github.com/o/r)'
			)
		});
		const body = container.querySelector('.body');
		expect(body?.querySelector('script, img, svg, iframe')).toBeNull();
		const links = [...(body?.querySelectorAll('a') ?? [])];
		expect(links.map((a) => a.getAttribute('href'))).toEqual(['https://github.com/o/r']);
		expect(links[0]?.getAttribute('rel')).toBe('noopener noreferrer');
		expect(links[0]?.getAttribute('target')).toBe('_blank');
		expect(body?.textContent).toContain('<img/src=x/onerror=alert(1)>');
		for (const el of body?.querySelectorAll('*') ?? []) {
			expect([...el.attributes].filter((a) => a.name.startsWith('on'))).toEqual([]);
		}
	});
});
