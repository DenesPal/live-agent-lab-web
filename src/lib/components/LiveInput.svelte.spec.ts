import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import type { SendInputResult, UserInput } from '#lib/conversation/recorder.ts';
import type { ImageDeps } from '#lib/images.ts';
import LiveInput from './LiveInput.svelte';

/** jsdom has no canvas: "renders" to a data URL naming the edge, so the sent image is known. */
const deps: ImageDeps = {
	render: (_blob, edge) =>
		Promise.resolve({ dataUrl: `data:image/jpeg;base64,E${edge}`, width: edge, height: edge })
};

function setup(result: SendInputResult = { ok: true }) {
	const sent: UserInput[] = [];
	const onsend = vi.fn((input: UserInput) => {
		sent.push(input);
		return result;
	});
	const view = render(LiveInput, { onsend, deps });
	const box = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message to the model' });
	const sendButton = screen.getByRole('button', { name: 'Send to the model' });
	return { ...view, sent, onsend, box, sendButton };
}

const screenshot = (name = '') => new File(['png'], name, { type: 'image/png' });

/** A paste event carrying files, as the browser builds it for a screenshot. */
function pasteFiles(target: HTMLElement, files: File[]) {
	const event = new Event('paste', { bubbles: true, cancelable: true });
	Object.defineProperty(event, 'clipboardData', { value: { files } });
	target.dispatchEvent(event);
	return event;
}

describe('LiveInput (#117)', () => {
	it('sends typed text with Enter and clears the box', async () => {
		const t = setup();
		expect(t.sendButton).toHaveProperty('disabled', true);
		await fireEvent.input(t.box, { target: { value: 'The flag is --no-verify' } });
		await fireEvent.keyDown(t.box, { key: 'Enter' });
		expect(t.sent).toEqual([{ text: 'The flag is --no-verify', images: [] }]);
		expect(t.box.value).toBe('');
	});

	it('keeps Shift+Enter and IME composition for new lines and words', async () => {
		const t = setup();
		await fireEvent.input(t.box, { target: { value: 'line' } });
		await fireEvent.keyDown(t.box, { key: 'Enter', shiftKey: true });
		await fireEvent.keyDown(t.box, { key: 'Enter', isComposing: true });
		expect(t.onsend).not.toHaveBeenCalled();
	});

	it('sends a pasted URL or log text as text (the browser pastes it as usual)', async () => {
		const t = setup();
		const event = pasteFiles(t.box, []);
		expect(event.defaultPrevented).toBe(false);
		await fireEvent.input(t.box, {
			target: { value: 'https://example.com/run/42\n2026-11-24 ERROR timeout' }
		});
		await fireEvent.click(t.sendButton);
		expect(t.sent[0].text).toBe('https://example.com/run/42\n2026-11-24 ERROR timeout');
	});

	it('stages pasted screenshots as previews and sends them with the text in one message', async () => {
		const t = setup();
		const event = pasteFiles(t.box, [screenshot(), screenshot('second.png')]);
		expect(event.defaultPrevented).toBe(true);
		await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(2));
		expect(screen.getByRole('img', { name: 'Pasted image' })).toBeTruthy();
		await fireEvent.input(t.box, { target: { value: 'What is wrong here?' } });
		await fireEvent.click(t.sendButton);
		expect(t.sent).toHaveLength(1);
		expect(t.sent[0].text).toBe('What is wrong here?');
		expect(t.sent[0].images.map((i) => [i.name, i.dataUrl, i.thumb])).toEqual([
			['Pasted image', 'data:image/jpeg;base64,E1568', 'data:image/jpeg;base64,E480'],
			['second.png', 'data:image/jpeg;base64,E1568', 'data:image/jpeg;base64,E480']
		]);
		expect(screen.queryAllByRole('img')).toHaveLength(0);
	});

	it('sends images without text, and lets one be removed first', async () => {
		const t = setup();
		pasteFiles(t.box, [screenshot('a.png'), screenshot('b.png')]);
		await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(2));
		await fireEvent.click(screen.getByRole('button', { name: 'Remove a.png' }));
		await fireEvent.click(t.sendButton);
		expect(t.sent[0]).toMatchObject({ text: '', images: [{ name: 'b.png' }] });
	});

	it('adds images picked with the file button, ignoring other files', async () => {
		const t = setup();
		const input = t.container.querySelector('input[type=file]') as HTMLInputElement;
		Object.defineProperty(input, 'files', {
			value: [screenshot('pick.png'), new File(['x'], 'notes.txt', { type: 'text/plain' })]
		});
		await fireEvent.change(input);
		await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(1));
		expect(screen.getByRole('img', { name: 'pick.png' })).toBeTruthy();
	});

	it('limits a message to 8 images', async () => {
		const t = setup();
		pasteFiles(
			t.box,
			Array.from({ length: 10 }, (_, i) => screenshot(`s${i}.png`))
		);
		await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(8));
		expect(screen.getByRole('alert').textContent).toContain('At most 8 images');
	});

	it('keeps what was typed and pasted when the send fails, and says why', async () => {
		const t = setup({ ok: false, error: 'Could not send: the connection is not open.' });
		pasteFiles(t.box, [screenshot('a.png')]);
		await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(1));
		await fireEvent.input(t.box, { target: { value: 'keep me' } });
		await fireEvent.click(t.sendButton);
		expect(screen.getByRole('alert').textContent).toBe(
			'Could not send: the connection is not open.'
		);
		expect(t.box.value).toBe('keep me');
		expect(screen.getAllByRole('img')).toHaveLength(1);
	});

	it('shows an image that cannot be read as an error', async () => {
		const failing: ImageDeps = { render: () => Promise.reject(new Error('decode')) };
		render(LiveInput, { onsend: () => ({ ok: true }), deps: failing });
		pasteFiles(screen.getByRole('textbox'), [screenshot('bad.png')]);
		await waitFor(() =>
			expect(screen.getByRole('alert').textContent).toBe('Could not read bad.png as an image.')
		);
	});

	it('sends nothing while disabled', async () => {
		const onsend = vi.fn(() => ({ ok: true }) as const);
		render(LiveInput, { onsend, deps, disabled: true });
		const box = screen.getByRole('textbox');
		await fireEvent.input(box, { target: { value: 'x' } });
		await fireEvent.keyDown(box, { key: 'Enter' });
		expect(onsend).not.toHaveBeenCalled();
	});
});
