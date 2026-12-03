import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import OverrideChoice from './OverrideChoice.svelte';

const radios = (container: HTMLElement) => [
	...container.querySelectorAll<HTMLInputElement>('input[type="radio"]')
];
const labels = (container: HTMLElement) =>
	radios(container).map((r) => r.parentElement?.textContent?.trim());
const checked = (container: HTMLElement) => radios(container).find((r) => r.checked)?.value;

describe('OverrideChoice', () => {
	it('is a labelled group of Default, On and Off, naming the global value', () => {
		const { container } = render(OverrideChoice, {
			id: 'w',
			legend: 'Whiteboard',
			value: '',
			inherit: true
		});
		expect(screen.getByRole('group', { name: 'Whiteboard' })).toBeTruthy();
		expect(labels(container)).toEqual(['Default (On)', 'On', 'Off']);
		expect(radios(container).map((r) => r.name)).toEqual(['w', 'w', 'w']);
	});

	it('shows Default (Off) when the global value is off', () => {
		const { container } = render(OverrideChoice, {
			id: 'w',
			legend: 'Whiteboard',
			value: '',
			inherit: false
		});
		expect(labels(container)[0]).toBe('Default (Off)');
	});

	it('selects Default when unset and keeps an existing On or Off selection', () => {
		for (const [value, expected] of [
			['', ''],
			['on', 'on'],
			['off', 'off']
		] as const) {
			const { container, unmount } = render(OverrideChoice, {
				id: 'w',
				legend: 'Whiteboard',
				value,
				inherit: true
			});
			expect(checked(container)).toBe(expected);
			unmount();
		}
	});

	it('switches between the choices, back to Default included', async () => {
		const { container } = render(OverrideChoice, {
			id: 'w',
			legend: 'Whiteboard',
			value: '',
			inherit: true
		});
		await fireEvent.click(screen.getByLabelText('Off'));
		expect(checked(container)).toBe('off');
		await fireEvent.click(screen.getByLabelText('On'));
		expect(checked(container)).toBe('on');
		await fireEvent.click(screen.getByLabelText('Default (On)'));
		expect(checked(container)).toBe('');
	});

	it('is described by the help text', () => {
		render(OverrideChoice, {
			id: 'w',
			legend: 'Whiteboard',
			value: '',
			inherit: true,
			describedBy: 'help'
		});
		expect(screen.getByRole('group').getAttribute('aria-describedby')).toBe('help');
	});
});
