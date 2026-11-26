import { describe, expect, it } from 'vitest';
import {
	FileError,
	fileKind,
	formatSize,
	isAttachable,
	prepareFile,
	TEXT_FILE_LIMIT,
	type FileDeps
} from './files';

const file = (name: string, type = '', body = 'x') => new File([body], name, { type });

const deps: FileDeps = {
	readText: (blob) => blob.text(),
	readDataUrl: () => Promise.resolve('data:;base64,AAAA')
};

describe('fileKind', () => {
	it('recognises PDFs by type or extension', () => {
		expect(fileKind(file('a.pdf', 'application/pdf'))).toBe('pdf');
		expect(fileKind(file('A.PDF'))).toBe('pdf');
	});

	it('recognises text, data and source files by type or extension', () => {
		for (const name of [
			'notes.txt',
			'plan.md',
			'data.csv',
			'conf.yaml',
			'app.ts',
			'main.py',
			'x.svelte',
			'Dockerfile',
			'a.log'
		]) {
			expect(fileKind(file(name)), name).toBe('text');
		}
		expect(fileKind(file('x', 'text/plain'))).toBe('text');
		expect(fileKind(file('x', 'application/json'))).toBe('text');
		expect(fileKind(file('x', 'application/ld+json'))).toBe('text');
		// SVG is XML the model reads as text; the image decoder may not take it.
		expect(fileKind(file('logo.svg', 'image/svg+xml'))).toBe('text');
	});

	it('leaves images to the image path, and refuses what no model reads', () => {
		expect(fileKind(file('a.png', 'image/png'))).toBeUndefined();
		expect(isAttachable(file('a.png', 'image/png'))).toBe(true);
		// `.ts` as MPEG transport stream video is not source code.
		expect(isAttachable(file('clip.ts', 'video/mp2t'))).toBe(false);
		for (const name of ['sheet.xlsx', 'doc.docx', 'a.zip', 'song.mp3', 'tool.exe']) {
			expect(isAttachable(file(name)), name).toBe(false);
		}
		// Environment files usually hold secrets, so they are not on the list.
		expect(isAttachable(file('.env'))).toBe(false);
		// Whatever type the browser reports for it.
		for (const name of ['.env', '.env.local', 'prod.env', 'server.pem', 'id.key']) {
			expect(isAttachable(file(name, 'text/plain')), name).toBe(false);
		}
		expect(isAttachable(file('environment.txt', 'text/plain'))).toBe(true);
	});
});

describe('prepareFile', () => {
	it('reads a text file as it is', async () => {
		const prepared = await prepareFile(file('n.md', '', '# hi'), 'f1', deps, 1000);
		expect(prepared).toEqual({
			id: 'f1',
			name: 'n.md',
			kind: 'text',
			size: 4,
			payload: { kind: 'text', text: '# hi' }
		});
	});

	it('sends a PDF as a PDF data URL, whatever type the browser read it as', async () => {
		const prepared = await prepareFile(file('a.pdf', 'application/pdf'), 'f1', deps, 1000);
		expect(prepared.payload).toEqual({ kind: 'pdf', dataUrl: 'data:application/pdf;base64,AAAA' });
	});

	it('refuses a PDF over the budget before reading it, and says how large one may be', async () => {
		const big = file('big.pdf', 'application/pdf', 'x'.repeat(5000));
		await expect(prepareFile(big, 'f', deps, 4000)).rejects.toThrow(
			/big\.pdf is too large.*up to 3 KB/
		);
	});

	it('refuses binary, empty and over-long text, and unreadable files', async () => {
		await expect(prepareFile(file('a.txt', '', 'a\u0000b'), 'f', deps, 1)).rejects.toThrow(
			'a.txt is not a text file.'
		);
		await expect(prepareFile(file('a.txt', '', '  \n'), 'f', deps, 1)).rejects.toThrow(
			'a.txt is empty.'
		);
		await expect(
			prepareFile(file('a.txt', '', 'x'.repeat(TEXT_FILE_LIMIT + 1)), 'f', deps, 1)
		).rejects.toThrow(FileError);
		const failing: FileDeps = { ...deps, readText: () => Promise.reject(new Error('io')) };
		await expect(prepareFile(file('a.txt'), 'f', failing, 1)).rejects.toThrow(
			'Could not read a.txt.'
		);
		await expect(prepareFile(file('a.docx'), 'f', deps, 1)).rejects.toThrow(
			"a.docx can't be sent: only images, PDFs and text files."
		);
	});
});

describe('formatSize', () => {
	it('uses bytes, KB and MB', () => {
		expect(formatSize(12)).toBe('12 B');
		expect(formatSize(1234)).toBe('1 KB');
		expect(formatSize(1_400_000)).toBe('1.4 MB');
	});
});
