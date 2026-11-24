// Prepares pasted or picked images for sending (#117): scaled and compressed to fit one data
// channel message, plus a small preview for the work panel. Browser-only rendering is injected.

/** Longest data URL sent for one image, in characters (the channel allows about 250,000 bytes). */
export const IMAGE_BUDGET = 180_000;
/** Longest side of a preview, in pixels. */
export const THUMB_EDGE = 480;
/** At most this many images in one message. */
export const MAX_IMAGES = 8;

export interface Rendered {
	/** A `data:image/jpeg;base64,…` URL. */
	dataUrl: string;
	width: number;
	height: number;
}

export interface ImageDeps {
	/** Draws the image no larger than `maxEdge` on its longest side as JPEG. Rejects when it isn't an image. */
	render(blob: Blob, maxEdge: number, quality: number): Promise<Rendered>;
}

export interface PreparedImage {
	id: string;
	name: string;
	/** What is sent to the model. */
	dataUrl: string;
	/** What the work panel shows. */
	thumb: string;
}

export class ImageError extends Error {
	override name = 'ImageError';
}

/** Longest side, then quality, tried in turn until the image fits. */
const STEPS: readonly (readonly [number, number])[] = [
	[1568, 0.85],
	[1568, 0.7],
	[1280, 0.7],
	[1024, 0.65],
	[768, 0.6],
	[512, 0.55]
];

export async function prepareImage(
	blob: Blob,
	name: string,
	id: string,
	deps: ImageDeps
): Promise<PreparedImage> {
	if (!blob.type.startsWith('image/')) throw new ImageError(`${name} is not an image.`);
	let dataUrl: string | undefined;
	try {
		for (const [edge, quality] of STEPS) {
			const rendered = await deps.render(blob, edge, quality);
			if (rendered.dataUrl.length <= IMAGE_BUDGET) {
				dataUrl = rendered.dataUrl;
				break;
			}
		}
		if (!dataUrl) throw new ImageError(`${name} is too large to send, even scaled down.`);
		const thumb = (await deps.render(blob, THUMB_EDGE, 0.7)).dataUrl;
		return { id, name, dataUrl, thumb };
	} catch (e) {
		if (e instanceof ImageError) throw e;
		throw new ImageError(`Could not read ${name} as an image.`);
	}
}

/** The real renderer: decodes with the browser and draws on a canvas, white behind transparency. */
export const browserImageDeps: ImageDeps = {
	async render(blob, maxEdge, quality) {
		const bitmap = await createImageBitmap(blob);
		try {
			const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
			const width = Math.max(1, Math.round(bitmap.width * scale));
			const height = Math.max(1, Math.round(bitmap.height * scale));
			const canvas = document.createElement('canvas');
			canvas.width = width;
			canvas.height = height;
			const context = canvas.getContext('2d');
			if (!context) throw new ImageError('No canvas available.');
			context.fillStyle = '#fff';
			context.fillRect(0, 0, width, height);
			context.drawImage(bitmap, 0, 0, width, height);
			return { dataUrl: canvas.toDataURL('image/jpeg', quality), width, height };
		} finally {
			bitmap.close();
		}
	}
};
