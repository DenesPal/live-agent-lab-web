import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import type { SendInputResult, UserInput } from '#lib/conversation/recorder.ts';
import type { FileDeps } from '#lib/files.ts';
import type { ImageDeps } from '#lib/images.ts';
import LiveInput from './LiveInput.svelte';

/** jsdom has no canvas: "renders" to a data URL naming the edge, so the sent image is known. */
const deps: ImageDeps = {
	open: () =>
		Promise.resolve({
			render: (edge: number) => ({
				dataUrl: `data:image/jpeg;base64,E${edge}`,
				width: edge,
				height: edge
			}),
			close: () => {}
		})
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
function pasteFiles(target: HTMLElement, files: File[], plain = '') {
	const event = new Event('paste', { bubbles: true, cancelable: true });
	Object.defineProperty(event, 'clipboardData', {
		value: { files, getData: (type: string) => (type === 'text/plain' ? plain : '') }
	});
	target.dispatchEvent(event);
	return event;
}

describe('LiveInput (#117)', () => {
	it('sends typed text with Enter and clears the box', async () => {
		const t = setup();
		expect(t.sendButton).toHaveProperty('disabled', true);
		await fireEvent.input(t.box, { target: { value: 'The flag is --no-verify' } });
		await fireEvent.keyDown(t.box, { key: 'Enter' });
		expect(t.sent).toEqual([{ text: 'The flag is --no-verify', images: [], files: [] }]);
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

	it('adds images picked with the file button, and names a secrets file it will not send', async () => {
		const t = setup();
		const input = t.container.querySelector('input[type=file]') as HTMLInputElement;
		Object.defineProperty(input, 'files', {
			value: [screenshot('pick.png'), new File(['x'], '.env', { type: 'text/plain' })]
		});
		await fireEvent.change(input);
		await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(1));
		expect(screen.getByRole('img', { name: 'pick.png' })).toBeTruthy();
		expect(screen.getByRole('alert').textContent).toBe(
			".env looks like secrets (.env, keys), so it can't be sent."
		);
	});

	it('limits a message to 8 attachments', async () => {
		const t = setup();
		pasteFiles(
			t.box,
			Array.from({ length: 10 }, (_, i) => screenshot(`s${i}.png`))
		);
		await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(8));
		expect(screen.getByRole('alert').textContent).toContain('At most 8 attachments');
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
		const failing: ImageDeps = { open: () => Promise.reject(new Error('decode')) };
		render(LiveInput, { onsend: () => ({ ok: true }), deps: failing });
		pasteFiles(screen.getByRole('textbox'), [screenshot('bad.png')]);
		await waitFor(() =>
			expect(screen.getByRole('alert').textContent).toBe('Could not read bad.png as an image.')
		);
	});

	it('pastes text as text when the clipboard also carries a picture of it', () => {
		const t = setup();
		const event = pasteFiles(t.box, [screenshot()], 'A1: build-42');
		expect(event.defaultPrevented).toBe(false);
		expect(screen.queryAllByRole('img')).toHaveLength(0);
	});

	/** A drop event carrying files. */
	function drop(target: Element, files: File[]) {
		const event = new Event('drop', { bubbles: true, cancelable: true });
		Object.defineProperty(event, 'dataTransfer', { value: { files, types: ['Files'] } });
		target.dispatchEvent(event);
		return event;
	}

	it('takes dropped images, and keeps the browser from opening files it cannot send', async () => {
		const t = setup();
		const zone = t.container.querySelector('.live-input')!;
		const doc = drop(zone, [new File(['KEY=1'], 'prod.env', { type: '' })]);
		expect(doc.defaultPrevented).toBe(true);
		await waitFor(() =>
			expect(screen.getByRole('alert').textContent).toBe(
				"prod.env looks like secrets (.env, keys), so it can't be sent."
			)
		);
		expect(drop(zone, [screenshot('drop.png')]).defaultPrevented).toBe(true);
		await waitFor(() => expect(screen.getByRole('img', { name: 'drop.png' })).toBeTruthy());
	});

	it('scales images to the budget the connection allows', async () => {
		let asked = 0;
		const budget = () => {
			asked++;
			return 1000;
		};
		// The first renderings are too large for the budget; a smaller edge fits.
		const sized: ImageDeps = {
			open: () =>
				Promise.resolve({
					render: (edge: number) => ({
						dataUrl: `data:image/jpeg;base64,${'A'.repeat(edge > 512 ? 5000 : 10)}`,
						width: edge,
						height: edge
					}),
					close: () => {}
				})
		};
		const sent: UserInput[] = [];
		render(LiveInput, {
			onsend: (input: UserInput) => {
				sent.push(input);
				return { ok: true } as const;
			},
			deps: sized,
			budget
		});
		pasteFiles(screen.getByRole('textbox'), [screenshot('a.png')]);
		await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(1));
		await fireEvent.click(screen.getByRole('button', { name: 'Send to the model' }));
		// Once when added, once more at Send.
		expect(asked).toBe(2);
		expect(sent[0].images[0].dataUrl.length).toBeLessThanOrEqual(1000);
	});

	it('refuses at Send an image added before the connection allowed less, and names it', async () => {
		let limit = 1_000_000;
		const onsend = vi.fn(() => ({ ok: true }) as const);
		render(LiveInput, { onsend, deps, budget: () => limit });
		pasteFiles(screen.getByRole('textbox'), [screenshot('early.png')]);
		await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(1));
		limit = 5;
		await fireEvent.click(screen.getByRole('button', { name: 'Send to the model' }));
		expect(onsend).not.toHaveBeenCalled();
		expect(screen.getByRole('alert').textContent).toBe(
			'early.png is too large for this connection. Remove it and add it again.'
		);
	});

	it('links the error to the box and returns focus to it after a send', async () => {
		const t = setup();
		t.box.focus();
		await fireEvent.input(t.box, { target: { value: 'hello' } });
		await fireEvent.click(t.sendButton);
		expect(document.activeElement).toBe(t.box);
		const zone = t.container.querySelector('.live-input')!;
		drop(zone, [new File(['x'], 'id.pem', { type: 'application/x-pem-file' })]);
		await waitFor(() => expect(t.box.getAttribute('aria-invalid')).toBe('true'));
		expect(document.getElementById(t.box.getAttribute('aria-describedby')!)?.textContent).toBe(
			"id.pem looks like secrets (.env, keys), so it can't be sent."
		);
	});

	it('keeps the order images were added in, even when a later one is ready first', async () => {
		const gates = new Map<string, () => void>();
		const slow: ImageDeps = {
			open: (blob) =>
				new Promise((resolve) => {
					const name = (blob as File).name;
					gates.set(name, () =>
						resolve({
							render: () => ({ dataUrl: `data:image/jpeg;base64,${name}`, width: 1, height: 1 }),
							close: () => {}
						})
					);
				})
		};
		const sent: UserInput[] = [];
		render(LiveInput, {
			onsend: (input: UserInput) => {
				sent.push(input);
				return { ok: true } as const;
			},
			deps: slow
		});
		pasteFiles(screen.getByRole('textbox'), [screenshot('first.png'), screenshot('second.png')]);
		await waitFor(() => expect(gates.size).toBe(2));
		gates.get('second.png')!();
		await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(1));
		gates.get('first.png')!();
		await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(2));
		await fireEvent.click(screen.getByRole('button', { name: 'Send to the model' }));
		expect(sent[0].images.map((i) => i.name)).toEqual(['first.png', 'second.png']);
	});

	describe('files (#133)', () => {
		const fileDeps: FileDeps = {
			readText: (blob) => blob.text(),
			readDataUrl: () => Promise.resolve('data:;base64,JVBERg==')
		};
		const note = (name = 'notes.md', body = '# Plan\nship it') =>
			new File([body], name, { type: '' });
		const pdf = (name = 'spec.pdf') => new File(['%PDF-1.7'], name, { type: 'application/pdf' });

		function setupFiles() {
			const sent: UserInput[] = [];
			const onsend = vi.fn((input: UserInput) => {
				sent.push(input);
				return { ok: true } as const;
			});
			const view = render(LiveInput, { onsend, deps, fileDeps });
			return { ...view, sent, box: screen.getByRole('textbox') };
		}

		it('stages several files as chips and sends them together with images and text', async () => {
			const t = setupFiles();
			const input = t.container.querySelector('input[type=file]') as HTMLInputElement;
			Object.defineProperty(input, 'files', {
				value: [pdf(), note(), screenshot('shot.png')]
			});
			await fireEvent.change(input);
			await waitFor(() => expect(screen.getByText('notes.md')).toBeTruthy());
			expect(screen.getByText('spec.pdf')).toBeTruthy();
			expect(screen.getByText(/^PDF · /)).toBeTruthy();
			expect(screen.getByText(/^Text · /)).toBeTruthy();
			await waitFor(() => expect(screen.getByRole('img', { name: 'shot.png' })).toBeTruthy());
			await fireEvent.input(t.box, { target: { value: 'Compare these' } });
			await fireEvent.click(screen.getByRole('button', { name: 'Send to the model' }));
			expect(t.sent).toHaveLength(1);
			expect(t.sent[0].text).toBe('Compare these');
			expect(t.sent[0].images.map((i) => i.name)).toEqual(['shot.png']);
			expect(t.sent[0].files).toEqual([
				{
					name: 'spec.pdf',
					size: 8,
					kind: 'pdf',
					payload: { kind: 'pdf', dataUrl: 'data:application/pdf;base64,JVBERg==' }
				},
				{
					name: 'notes.md',
					size: 14,
					kind: 'text',
					payload: { kind: 'text', text: '# Plan\nship it' }
				}
			]);
			expect(screen.queryByText('notes.md')).toBeNull();
		});

		it('sends any other file as it is, for OpenAI to take or refuse', async () => {
			const t = setupFiles();
			pasteFiles(t.box, [new File(['PK'], 'budget.xlsx', { type: '' })]);
			await waitFor(() => expect(screen.getByText('budget.xlsx')).toBeTruthy());
			expect(screen.getByText(/^File · /)).toBeTruthy();
			await fireEvent.click(screen.getByRole('button', { name: 'Send to the model' }));
			expect(t.sent[0].files).toEqual([
				{
					name: 'budget.xlsx',
					size: 2,
					kind: 'other',
					payload: { kind: 'other', dataUrl: 'data:application/octet-stream;base64,JVBERg==' }
				}
			]);
		});

		it('sends a file alone, and lets it be removed first', async () => {
			const t = setupFiles();
			pasteFiles(t.box, [note('a.md'), note('b.md')]);
			await waitFor(() => expect(screen.getByText('b.md')).toBeTruthy());
			await fireEvent.click(screen.getByRole('button', { name: 'Remove a.md' }));
			await fireEvent.click(screen.getByRole('button', { name: 'Send to the model' }));
			expect(t.sent[0]).toMatchObject({ text: '', images: [], files: [{ name: 'b.md' }] });
		});

		it('takes dropped files', async () => {
			const t = setupFiles();
			const zone = t.container.querySelector('.live-input')!;
			expect(drop(zone, [note('dropped.log')]).defaultPrevented).toBe(true);
			await waitFor(() => expect(screen.getByText('dropped.log')).toBeTruthy());
		});

		it('names pasted secrets files, and caps the text in one message', async () => {
			const t = setupFiles();
			pasteFiles(t.box, [new File(['PK'], '.env.local', { type: '' })]);
			await waitFor(() =>
				expect(screen.getByRole('alert').textContent).toBe(
					".env.local looks like secrets (.env, keys), so it can't be sent."
				)
			);
			const big = (name: string) => note(name, 'x'.repeat(150_000));
			pasteFiles(t.box, [big('a.txt'), big('b.txt')]);
			await waitFor(() => expect(screen.getByText('a.txt')).toBeTruthy());
			pasteFiles(t.box, [big('c.txt')]);
			await waitFor(() =>
				expect(screen.getByRole('alert').textContent).toContain('over 300000 characters')
			);
			expect(screen.queryByText('c.txt')).toBeNull();
		});

		it('refuses a file that is not text, and a PDF over the connection limit', async () => {
			const t = setupFiles();
			pasteFiles(t.box, [new File(['\u0000\u0001'], 'blob.txt', { type: 'text/plain' })]);
			await waitFor(() =>
				expect(screen.getByRole('alert').textContent).toBe('blob.txt is not a text file.')
			);
			render(LiveInput, { onsend: () => ({ ok: true }), deps, fileDeps, budget: () => 20 });
			pasteFiles(screen.getAllByRole('textbox')[1], [pdf('big.pdf')]);
			await waitFor(() =>
				expect(screen.getAllByRole('alert').at(-1)?.textContent).toContain('big.pdf is too large')
			);
			expect(screen.queryByText('big.pdf')).toBeNull();
		});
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
