import { fireEvent, render } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import { LANGUAGES } from '#lib/languages.ts';
import LanguageSelect from './LanguageSelect.svelte';

const options = (container: HTMLElement) =>
	[...container.querySelectorAll('option')].map((o) => o.textContent?.trim());
const select = (container: HTMLElement) => container.querySelector<HTMLSelectElement>('select')!;

describe('LanguageSelect', () => {
	it('is a dropdown of the languages, with no empty choice when a language is required', () => {
		const { container } = render(LanguageSelect, { id: 'l', value: 'English' });
		expect(container.querySelector('input')).toBeNull();
		expect(options(container)).toEqual([...LANGUAGES]);
		expect(select(container).id).toBe('l');
		expect(select(container).value).toBe('English');
	});

	it('offers the empty "Global Default" choice for an override, and selects it when unset', () => {
		const { container } = render(LanguageSelect, { id: 'l', value: '', inherit: 'Hungarian' });
		expect(options(container)).toEqual(['Global Default (Hungarian)', ...LANGUAGES]);
		expect(select(container).value).toBe('');
	});

	it('names English when that is the global language', () => {
		const { container } = render(LanguageSelect, { id: 'l', value: '', inherit: 'English' });
		expect(options(container)[0]).toBe('Global Default (English)');
	});

	it('selects the override when one is set', () => {
		const { container } = render(LanguageSelect, { id: 'l', value: 'German', inherit: 'English' });
		expect(select(container).value).toBe('German');
	});

	it('keeps a saved free-text language selectable', () => {
		const { container } = render(LanguageSelect, { id: 'l', value: 'Hungarian (formal)' });
		expect(options(container)[0]).toBe('Hungarian (formal)');
		expect(select(container).value).toBe('Hungarian (formal)');
	});

	it('writes the chosen language to the bound value, and the empty choice back to ""', async () => {
		const { container } = render(LanguageSelect, { id: 'l', value: 'German', inherit: 'English' });
		await fireEvent.change(select(container), { target: { value: 'French' } });
		expect(select(container).value).toBe('French');
		await fireEvent.change(select(container), { target: { value: '' } });
		expect(select(container).value).toBe('');
	});
});
