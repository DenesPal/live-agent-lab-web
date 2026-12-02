import { fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { describe, expect, it } from 'vitest';
import { OTHER } from '#lib/components/other-choice.svelte.ts';
import ModelSelect from './ModelSelect.svelte';

// Newest first, as parseModelList returns them.
const ids = ['gpt-live-1.1', 'gpt-6-luna', 'gpt-realtime', 'text-embedding-3-small', 'gpt-6-mini'];
const base = { id: 'm', label: 'Voice model', kind: 'voice' as const, ids };

const options = (container: HTMLElement) =>
	[...container.querySelectorAll('option')].map((o) => o.textContent?.trim());

describe('ModelSelect', () => {
	it('is a text field while no list is known', () => {
		const { container } = render(ModelSelect, { ...base, ids: [], value: 'gpt-live-1.1' });
		expect(container.querySelector('select')).toBeNull();
		expect(container.querySelector<HTMLInputElement>('input#m')?.value).toBe('gpt-live-1.1');
	});

	it('lists only voice models for a voice setting, in list order', () => {
		const { container } = render(ModelSelect, { ...base, value: 'gpt-live-1.1' });
		expect(container.querySelector('optgroup')).toBeNull();
		expect(options(container)).toEqual(['gpt-live-1.1', 'gpt-realtime', 'Other (type an id)…']);
		expect(container.querySelector<HTMLSelectElement>('select')?.value).toBe('gpt-live-1.1');
	});

	it('lists only text models for a text setting, in list order', () => {
		const { container } = render(ModelSelect, { ...base, kind: 'text', value: 'gpt-6-luna' });
		expect(options(container)).toEqual(['gpt-6-luna', 'gpt-6-mini', 'Other (type an id)…']);
	});

	it('keeps a saved id of the other kind selectable, with a hint', () => {
		const { container } = render(ModelSelect, { ...base, value: 'gpt-6-luna' });
		expect(options(container)).toEqual([
			'gpt-6-luna (may not be a voice model)',
			'gpt-live-1.1',
			'gpt-realtime',
			'Other (type an id)…'
		]);
		expect(container.querySelector<HTMLSelectElement>('select')?.value).toBe('gpt-6-luna');
	});

	it('says so when the key lists no models of the kind', () => {
		const { container } = render(ModelSelect, {
			...base,
			ids: ['gpt-6-luna'],
			value: 'gpt-live-1.1'
		});
		expect(options(container)).toEqual([
			"gpt-live-1.1 (not in your key's list)",
			"No voice models in your key's list",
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

	it('opens a named id field for "Other" without moving focus, and closes it when the value is replaced', async () => {
		const { container, getByLabelText, rerender } = render(ModelSelect, {
			...base,
			value: 'gpt-live-1.1'
		});
		const select = container.querySelector('select') as HTMLSelectElement;
		select.focus();
		select.value = OTHER;
		await fireEvent.change(select);
		await tick();
		const input = getByLabelText('Voice model: model id') as HTMLInputElement;
		expect(document.activeElement).toBe(select);
		expect(input.value).toBe('gpt-live-1.1');

		await rerender({ ...base, value: 'gpt-6-luna' });
		expect(container.querySelector('input')).toBeNull();
		expect(select.value).toBe('gpt-6-luna');
	});

	it('closes "Other" when the page bumps the revision, even for the same value', async () => {
		const { container, rerender } = render(ModelSelect, {
			...base,
			value: 'gpt-live-2',
			revision: 0
		});
		const select = container.querySelector('select') as HTMLSelectElement;
		select.value = OTHER;
		await fireEvent.change(select);
		expect(container.querySelector('input')).not.toBeNull();

		await rerender({ ...base, value: 'gpt-live-2', revision: 1 });
		expect(container.querySelector('input')).toBeNull();
		expect(select.value).toBe('gpt-live-2');
	});

	it('closes "Other" on a bumped revision when the value stays empty', async () => {
		const { container, rerender } = render(ModelSelect, {
			...base,
			value: '',
			inherit: 'gpt-6-luna',
			revision: 0
		});
		const select = container.querySelector('select') as HTMLSelectElement;
		select.value = OTHER;
		await fireEvent.change(select);
		expect(container.querySelector('input')).not.toBeNull();

		await rerender({ ...base, value: '', inherit: 'gpt-6-luna', revision: 1 });
		expect(container.querySelector('input')).toBeNull();
		expect(select.value).toBe('');
	});

	it('selects the listed model for a saved id with surrounding spaces', () => {
		const { container } = render(ModelSelect, { ...base, value: ' gpt-realtime ' });
		expect(container.querySelector<HTMLSelectElement>('select')?.value).toBe('gpt-realtime');
		expect(options(container)).toEqual(['gpt-live-1.1', 'gpt-realtime', 'Other (type an id)…']);
	});

	it('does not mistake a saved id that looks like a placeholder for "Other"', async () => {
		const bound = { value: '(other)' };
		const { container } = render(ModelSelect, {
			...base,
			get value() {
				return bound.value;
			},
			set value(next: string) {
				bound.value = next;
			}
		});
		const select = container.querySelector('select') as HTMLSelectElement;
		select.value = '(other)';
		await fireEvent.change(select);
		expect(container.querySelector('input')).toBeNull();
		expect(bound.value).toBe('(other)');
		expect(select.selectedOptions[0].textContent).toContain('not in your key');
	});
});
