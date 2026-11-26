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
		// Also when the name has no .svg.
		expect(fileKind(file('logo', 'image/svg+xml'))).toBe('text');
		expect(isAttachable(file('logo', 'image/svg+xml'))).toBe(true);
	});

	it('leaves images to the image path, sends any other file, and refuses secrets', () => {
		expect(fileKind(file('a.png', 'image/png'))).toBeUndefined();
		expect(isAttachable(file('a.png', 'image/png'))).toBe(true);
		// `.ts` as MPEG transport stream video is not source code.
		// Source files some systems report as MPEG transport stream video are read as text.
		expect(fileKind(file('app.ts', 'video/mp2t'))).toBe('text');
		expect(fileKind(file('clip.mp4', 'video/mp4'))).toBe('other');
		// A large `.MTS` is a camcorder clip, not source code.
		expect(fileKind({ name: 'a.MTS', type: 'video/mp2t', size: 50_000_000 })).toBe('other');
		// Everything else is sent, and OpenAI refuses what it can't read.
		for (const name of ['sheet.xlsx', 'doc.docx', 'a.zip', 'song.mp3', 'tool.exe']) {
			expect(isAttachable(file(name)), name).toBe(true);
			expect(fileKind(file(name)), name).toBe('other');
		}
		// Environment files usually hold secrets, so they are not on the list.
		expect(isAttachable(file('.env'))).toBe(false);
		for (const name of [
			'id_rsa',
			'id_ed25519',
			'keys.ppk',
			'db.kdbx',
			'.netrc',
			'.npmrc',
			'.pypirc',
			'.git-credentials',
			'id_rsa_work',
			'credentials'
		]) {
			expect(isAttachable(file(name)), name).toBe(false);
		}
		expect(isAttachable(file('id_rsa.pub'))).toBe(true);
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

	it('sends any other file as a data URL of its own type, within the budget', async () => {
		const prepared = await prepareFile(file('b.xlsx', 'application/vnd.ms-excel'), 'f', deps, 1000);
		expect(prepared).toMatchObject({
			kind: 'other',
			payload: { kind: 'other', dataUrl: 'data:application/vnd.ms-excel;base64,AAAA' }
		});
		const octet = await prepareFile(file('b.bin'), 'f', deps, 1000);
		expect(octet.payload).toEqual({
			kind: 'other',
			dataUrl: 'data:application/octet-stream;base64,AAAA'
		});
		await expect(prepareFile(file('b.bin', '', 'x'.repeat(5000)), 'f', deps, 4000)).rejects.toThrow(
			/b\.bin is too large.*files up to/
		);
	});

	it('sends text with NUL bytes as a file, and gives an odd type no parameters or commas', async () => {
		const utf16 = await prepareFile(file('log.txt', 'text/plain', 'a\u0000b'), 'f', deps, 1000);
		expect(utf16).toMatchObject({ kind: 'other', payload: { kind: 'other' } });
		const odd = await prepareFile(file('a.bin', 'a/b,c'), 'f', deps, 1000);
		expect(odd.payload).toEqual({
			kind: 'other',
			dataUrl: 'data:application/octet-stream;base64,AAAA'
		});
		const params = await prepareFile(file('a.bin', 'application/x-foo; v=1'), 'f', deps, 1000);
		expect(params.payload).toEqual({
			kind: 'other',
			dataUrl: 'data:application/octet-stream;base64,AAAA'
		});
	});

	it('refuses binary, empty and over-long text, and unreadable files', async () => {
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
		await expect(prepareFile(file('.env', 'text/plain'), 'f', deps, 1)).rejects.toThrow(
			".env isn't sent: it looks like a secrets file."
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
