import { fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { describe, expect, it } from 'vitest';
import ModelSelect from './ModelSelect.svelte';

const ids = ['gpt-6-luna', 'gpt-live-1.1', 'text-embedding-3-small'];
const base = { id: 'm', label: 'Voice model', kind: 'voice' as const, ids };

const options = (container: HTMLElement) =>
	[...container.querySelectorAll('option')].map((o) => o.textContent?.trim());

describe('ModelSelect', () => {
	it('is a text field while no list is known', () => {
		const { container } = render(ModelSelect, { ...base, ids: [], value: 'gpt-live-1.1' });
		expect(container.querySelector('select')).toBeNull();
		expect(container.querySelector<HTMLInputElement>('input#m')?.value).toBe('gpt-live-1.1');
	});

	it('groups fitting models first and keeps the rest', () => {
		const { container } = render(ModelSelect, { ...base, value: 'gpt-live-1.1' });
		const groups = [...container.querySelectorAll('optgroup')].map((g) => g.label);
		expect(groups).toEqual(['Voice models', 'Other models']);
		expect(options(container)).toEqual([
			'gpt-live-1.1',
			'gpt-6-luna',
			'text-embedding-3-small',
			'Other (type an id)…'
		]);
		expect(container.querySelector<HTMLSelectElement>('select')?.value).toBe('gpt-live-1.1');
	});

	it("keeps a saved id the key doesn't list", () => {
		const { container } = render(ModelSelect, { ...base, value: 'gpt-live-2' });
		expect(options(container)[0]).toBe("gpt-live-2 (not in your key's list)");
		expect(container.querySelector<HTMLSelectElement>('select')?.value).toBe('gpt-live-2');
	});

	it('offers the global setting as the empty choice for an override', () => {
		const { container } = render(ModelSelect, {
			...base,
			kind: 'text',
			value: '',
			inherit: 'gpt-6-luna'
		});
		expect(options(container)[0]).toBe('Global setting (gpt-6-luna)');
		expect(container.querySelector<HTMLSelectElement>('select')?.value).toBe('');
	});

	it('opens a focused, named id field for "Other" and closes it when the value is replaced', async () => {
		const { container, getByLabelText, rerender } = render(ModelSelect, {
			...base,
			value: 'gpt-live-1.1'
		});
		const select = container.querySelector('select') as HTMLSelectElement;
		select.value = '(other)';
		await fireEvent.change(select);
		await tick();
		const input = getByLabelText('Voice model: model id') as HTMLInputElement;
		expect(document.activeElement).toBe(input);
		expect(input.value).toBe('gpt-live-1.1');

		await rerender({ ...base, value: 'gpt-6-luna' });
		expect(container.querySelector('input')).toBeNull();
		expect(select.value).toBe('gpt-6-luna');
	});
});
