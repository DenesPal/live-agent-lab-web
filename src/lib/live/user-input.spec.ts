import { describe, expect, it } from 'vitest';
import { MAX_EVENT_BYTES, userMessageEvents } from './user-input';

const image = (chars: number) => `data:image/jpeg;base64,${'A'.repeat(chars)}`;

describe('userMessageEvents', () => {
	it('puts typed text in one user message', () => {
		expect(userMessageEvents({ text: ' The repo is svelte-gpt-live ', images: [] })).toEqual({
			ok: true,
			events: [
				{
					type: 'response.item.create',
					item: {
						type: 'message',
						role: 'user',
						content: [{ type: 'input_text', text: 'The repo is svelte-gpt-live' }]
					}
				}
			]
		});
	});

	it('sends text and several images together when they fit in one event', () => {
		const result = userMessageEvents({
			text: 'Why does this fail?',
			images: [image(10), image(20)]
		});
		expect(result).toMatchObject({ ok: true });
		if (!result.ok) return;
		expect(result.events).toHaveLength(1);
		expect(result.events[0]).toEqual({
			type: 'response.item.create',
			item: {
				type: 'message',
				role: 'user',
				content: [
					{ type: 'input_text', text: 'Why does this fail?' },
					{ type: 'input_image', image_url: image(10), detail: 'auto' },
					{ type: 'input_image', image_url: image(20), detail: 'auto' }
				]
			}
		});
	});

	it('gives an image without text a line saying what it is', () => {
		const result = userMessageEvents({ text: '  ', images: [image(5), image(5)] });
		expect(JSON.stringify(result)).toContain('The user pasted 2 images.');
	});

	it('sends each image as its own message when together they exceed one event', () => {
		const big = Math.floor(MAX_EVENT_BYTES * 0.6);
		const result = userMessageEvents({ text: 'Both screens', images: [image(big), image(big)] });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.events).toHaveLength(3);
		const contents = result.events.map(
			(e) => (e.item as { content: { type: string; text?: string }[] }).content
		);
		expect(contents[0]).toEqual([{ type: 'input_text', text: 'Both screens' }]);
		expect(contents[1][0].text).toBe('Image 1 of 2, pasted by the user:');
		expect(contents[2][1].type).toBe('input_image');
	});

	it('fails when one image alone is too large, or there is nothing to send', () => {
		expect(userMessageEvents({ text: '', images: [image(MAX_EVENT_BYTES)] })).toEqual({
			ok: false
		});
		expect(userMessageEvents({ text: ' ', images: [] })).toEqual({ ok: false });
	});
});
