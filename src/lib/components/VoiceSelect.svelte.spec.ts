import { fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { describe, expect, it } from 'vitest';
import { VOICES } from '#lib/voices.ts';
import VoiceSelect from './VoiceSelect.svelte';

const base = { id: 'v', label: 'Voice' };

const options = (container: HTMLElement) =>
	[...container.querySelectorAll('option')].map((o) => o.textContent?.trim());
const select = (container: HTMLElement) => container.querySelector('select') as HTMLSelectElement;

describe('VoiceSelect', () => {
	it('offers the provider default first, selected for an empty value', () => {
		const { container } = render(VoiceSelect, { ...base, value: '' });
		expect(options(container)).toEqual(['Provider default', ...VOICES, 'Other (type a voice)…']);
		expect(select(container).value).toBe('');
	});

	it('selects a listed voice', () => {
		const { container } = render(VoiceSelect, { ...base, value: 'cedar' });
		expect(select(container).value).toBe('cedar');
		expect(options(container)).not.toContain('cedar (not in the list)');
	});

	it('sets the value to the voice that is chosen, and back to empty for the default', async () => {
		const bound = { value: '' };
		const { container } = render(VoiceSelect, {
			...base,
			get value() {
				return bound.value;
			},
			set value(next: string) {
				bound.value = next;
			}
		});
		select(container).value = 'ash';
		await fireEvent.change(select(container));
		expect(bound.value).toBe('ash');
		select(container).value = '';
		await fireEvent.change(select(container));
		expect(bound.value).toBe('');
	});

	it('keeps a saved voice that is not in the list, selected and marked', () => {
		const { container } = render(VoiceSelect, { ...base, value: 'my-voice' });
		expect(options(container)[1]).toBe('my-voice (not in the list)');
		expect(select(container).value).toBe('my-voice');
	});

	it('sets the value to what is typed in the "Other" field', async () => {
		const bound = { value: 'marin' };
		const { container, getByLabelText } = render(VoiceSelect, {
			...base,
			get value() {
				return bound.value;
			},
			set value(next: string) {
				bound.value = next;
			}
		});
		select(container).value = '(other)';
		await fireEvent.change(select(container));
		await tick();
		await fireEvent.input(getByLabelText('Voice: voice id'), { target: { value: 'my-voice' } });
		expect(bound.value).toBe('my-voice');
		expect(select(container).value).toBe('(other)');
	});

	it('opens a focused, named field for "Other" and closes it when the value is replaced', async () => {
		const { container, getByLabelText, rerender } = render(VoiceSelect, {
			...base,
			value: 'marin'
		});
		select(container).value = '(other)';
		await fireEvent.change(select(container));
		await tick();
		const input = getByLabelText('Voice: voice id') as HTMLInputElement;
		expect(document.activeElement).toBe(input);
		expect(input.value).toBe('marin');

		await rerender({ ...base, value: 'cedar' });
		expect(container.querySelector('input')).toBeNull();
		expect(select(container).value).toBe('cedar');
	});
});
