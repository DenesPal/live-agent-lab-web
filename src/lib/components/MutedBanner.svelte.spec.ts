import { render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import MutedBanner from './MutedBanner.svelte';

describe('MutedBanner', () => {
	it('says the microphone is muted', () => {
		render(MutedBanner);
		expect(screen.getByText('Microphone muted.')).toBeTruthy();
		expect(screen.getByText(/Press Unmute to talk/)).toBeTruthy();
	});

	it('is an overlay: out of the layout flow, centred, above the page, and click-through', () => {
		render(MutedBanner);
		const overlay = screen.getByTestId('muted-banner');
		// Positioned out of flow, so the content below neither moves nor resizes.
		expect(overlay.classList.contains('fixed')).toBe(true);
		expect(overlay.classList.contains('left-1/2')).toBe(true);
		expect(overlay.classList.contains('-translate-x-1/2')).toBe(true);
		expect(overlay.classList.contains('z-5')).toBe(true);
		// Clicks reach whatever is under it.
		expect(overlay.classList.contains('pointer-events-none')).toBe(true);
		// Semi-transparent, so the page shows through.
		const alert = overlay.firstElementChild;
		expect(alert?.classList.contains('bg-warning/40')).toBe(true);
		expect(alert?.classList.contains('backdrop-blur-sm')).toBe(true);
	});
});
