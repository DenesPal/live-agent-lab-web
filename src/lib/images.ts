// Prepares pasted or picked images for sending (#117): scaled and compressed to fit one data
// channel message, plus a small preview for the work panel. Browser-only rendering is injected.

/** Longest data URL sent for one image, in characters, when the channel allows it. */
export const IMAGE_BUDGET = 180_000;
/** Longest side of a preview, in pixels. */
export const THUMB_EDGE = 480;
/** At most this many images in one message. */
export const MAX_IMAGES = 8;
/** Bytes of a one-image event besides the data URL (envelope, caption, event id). */
const EVENT_OVERHEAD = 1_000;

/** The data URL budget for one image when an event may be at most `maxMessageBytes`. */
export function imageBudget(maxMessageBytes: number): number {
	return Math.max(0, Math.min(IMAGE_BUDGET, maxMessageBytes - EVENT_OVERHEAD));
}

export interface Rendered {
	/** A `data:image/jpeg;base64,…` URL. */
	dataUrl: string;
	width: number;
	height: number;
}

/** A decoded image, drawn as often as needed, then closed. */
export interface OpenedImage {
	/** Draws it no larger than `maxEdge` on its longest side as JPEG. */
	render(maxEdge: number, quality: number): Rendered;
	close(): void;
}

export interface ImageDeps {
	/** Decodes the image once. Rejects when it isn't one. */
	open(blob: Blob): Promise<OpenedImage>;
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
	[512, 0.55],
	[384, 0.5]
];

export async function prepareImage(
	blob: Blob,
	name: string,
	id: string,
	deps: ImageDeps,
	budget: number = IMAGE_BUDGET
): Promise<PreparedImage> {
	if (!blob.type.startsWith('image/')) throw new ImageError(`${name} is not an image.`);
	let image: OpenedImage;
	try {
		image = await deps.open(blob);
	} catch {
		throw new ImageError(`Could not read ${name} as an image.`);
	}
	try {
		let dataUrl: string | undefined;
		for (const [edge, quality] of STEPS) {
			const rendered = image.render(edge, quality);
			if (rendered.dataUrl.length <= budget) {
				dataUrl = rendered.dataUrl;
				break;
			}
		}
		if (!dataUrl) throw new ImageError(`${name} is too large to send, even scaled down.`);
		const thumb = image.render(THUMB_EDGE, 0.7).dataUrl;
		return { id, name, dataUrl, thumb };
	} catch (e) {
		if (e instanceof ImageError) throw e;
		throw new ImageError(`Could not read ${name} as an image.`);
	} finally {
		image.close();
	}
}

/** The real renderer: decodes with the browser and draws on a canvas, white behind transparency. */
export const browserImageDeps: ImageDeps = {
	async open(blob) {
		const bitmap = await createImageBitmap(blob);
		return {
			render(maxEdge, quality) {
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
			},
			close: () => bitmap.close()
		};
	}
};
