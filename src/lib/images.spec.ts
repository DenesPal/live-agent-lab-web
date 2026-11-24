import { describe, expect, it } from 'vitest';
import {
	IMAGE_BUDGET,
	ImageError,
	imageBudget,
	prepareImage,
	THUMB_EDGE,
	type ImageDeps
} from './images';

const url = (chars: number) => `data:image/jpeg;base64,${'A'.repeat(chars)}`;

/** Renders to a size that shrinks with the edge, and records the requests. */
function fakeDeps(sizeFor: (edge: number, quality: number) => number) {
	const calls: [number, number][] = [];
	let opened = 0;
	let closed = 0;
	const deps: ImageDeps = {
		open: () => {
			opened++;
			return Promise.resolve({
				render(edge, quality) {
					calls.push([edge, quality]);
					return { dataUrl: url(sizeFor(edge, quality)), width: edge, height: edge };
				},
				close: () => void closed++
			});
		}
	};
	return { deps, calls, counts: () => ({ opened, closed }) };
}

const png = (name = 'shot.png') => new File(['x'], name, { type: 'image/png' });

describe('prepareImage', () => {
	it('keeps the first rendering that fits, adds a preview, and decodes once', async () => {
		const { deps, calls, counts } = fakeDeps(() => 1000);
		const image = await prepareImage(png(), 'shot.png', 'i1', deps);
		expect(image.dataUrl).toHaveLength(url(1000).length);
		expect(image.name).toBe('shot.png');
		expect(calls).toEqual([
			[1568, 0.85],
			[THUMB_EDGE, 0.7]
		]);
		expect(counts()).toEqual({ opened: 1, closed: 1 });
	});

	it('scales down until the image fits one message', async () => {
		const { deps, calls } = fakeDeps((edge) => (edge > 1024 ? IMAGE_BUDGET * 2 : 5000));
		const image = await prepareImage(png(), 'big.png', 'i1', deps);
		expect(image.dataUrl.length).toBeLessThanOrEqual(IMAGE_BUDGET);
		expect(calls.map(([edge]) => edge)).toEqual([1568, 1568, 1280, 1024, THUMB_EDGE]);
	});

	it('fits a smaller budget when the connection takes smaller messages', async () => {
		const { deps } = fakeDeps((edge) => edge * 100);
		const budget = imageBudget(65_536);
		const image = await prepareImage(png(), 'a.png', 'i1', deps, budget);
		expect(image.dataUrl.length).toBeLessThanOrEqual(budget);
		expect(imageBudget(1_000_000)).toBe(IMAGE_BUDGET);
	});

	it('gives up on an image that never fits, and still closes it', async () => {
		const { deps, counts } = fakeDeps(() => IMAGE_BUDGET + 1);
		await expect(prepareImage(png(), 'huge.png', 'i1', deps)).rejects.toThrow(
			'huge.png is too large to send'
		);
		expect(counts().closed).toBe(1);
	});

	it('rejects what is not an image, and what the browser cannot decode', async () => {
		const { deps } = fakeDeps(() => 1);
		await expect(
			prepareImage(new File(['x'], 'a.txt', { type: 'text/plain' }), 'a.txt', 'i1', deps)
		).rejects.toBeInstanceOf(ImageError);
		const broken: ImageDeps = { open: () => Promise.reject(new Error('decode')) };
		await expect(prepareImage(png(), 'bad.png', 'i1', broken)).rejects.toThrow(
			'Could not read bad.png as an image.'
		);
	});
});
