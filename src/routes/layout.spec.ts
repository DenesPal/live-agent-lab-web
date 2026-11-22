import { describe, expect, it } from 'vitest';
import { prerender, ssr } from './+layout';

describe('root layout options', () => {
	it('renders as a client-only SPA', () => {
		expect(ssr).toBe(false);
		expect(prerender).toBe(false);
	});
});
