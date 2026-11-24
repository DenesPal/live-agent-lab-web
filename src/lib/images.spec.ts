import { describe, expect, it } from 'vitest';
import { IMAGE_BUDGET, ImageError, prepareImage, THUMB_EDGE, type ImageDeps } from './images';

const url = (chars: number) => `data:image/jpeg;base64,${'A'.repeat(chars)}`;

/** Renders to a size that shrinks with the edge, and records the requests. */
function fakeDeps(sizeFor: (edge: number, quality: number) => number) {
	const calls: [number, number][] = [];
	const deps: ImageDeps = {
		render(_blob, edge, quality) {
			calls.push([edge, quality]);
			return Promise.resolve({ dataUrl: url(sizeFor(edge, quality)), width: edge, height: edge });
		}
	};
	return { deps, calls };
}

const png = (name = 'shot.png') => new File(['x'], name, { type: 'image/png' });

describe('prepareImage', () => {
	it('keeps the first rendering that fits and adds a preview', async () => {
		const { deps, calls } = fakeDeps(() => 1000);
		const image = await prepareImage(png(), 'shot.png', 'i1', deps);
		expect(image.dataUrl).toHaveLength(url(1000).length);
		expect(image.name).toBe('shot.png');
		expect(calls).toEqual([
			[1568, 0.85],
			[THUMB_EDGE, 0.7]
		]);
	});

	it('scales down until the image fits one message', async () => {
		const { deps, calls } = fakeDeps((edge) => (edge > 1024 ? IMAGE_BUDGET * 2 : 5000));
		const image = await prepareImage(png(), 'big.png', 'i1', deps);
		expect(image.dataUrl.length).toBeLessThanOrEqual(IMAGE_BUDGET);
		expect(calls.map(([edge]) => edge)).toEqual([1568, 1568, 1280, 1024, THUMB_EDGE]);
	});

	it('gives up on an image that never fits', async () => {
		const { deps } = fakeDeps(() => IMAGE_BUDGET + 1);
		await expect(prepareImage(png(), 'huge.png', 'i1', deps)).rejects.toThrow(
			'huge.png is too large to send'
		);
	});

	it('rejects what is not an image, and what the browser cannot decode', async () => {
		const { deps } = fakeDeps(() => 1);
		await expect(
			prepareImage(new File(['x'], 'a.txt', { type: 'text/plain' }), 'a.txt', 'i1', deps)
		).rejects.toBeInstanceOf(ImageError);
		const broken: ImageDeps = { render: () => Promise.reject(new Error('decode')) };
		await expect(prepareImage(png(), 'bad.png', 'i1', broken)).rejects.toThrow(
			'Could not read bad.png as an image.'
		);
	});
});
