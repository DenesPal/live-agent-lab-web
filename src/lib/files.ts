// Prepares attached files for sending (#133). Images are handled in images.ts.
// A text file is read in the browser and goes as text with its name, which every model accepts
// and costs fewer tokens. Any other file (PDF, Office, …) goes as a base64 `input_file`, and
// OpenAI refuses what it can't read.

/** Most characters of one text file; longer files are refused rather than cut silently. */
export const TEXT_FILE_LIMIT = 200_000;
/** Most characters of text files in one message, all together (they stay in the conversation). */
export const TEXT_TOTAL_LIMIT = 300_000;
/** At most this many attachments (images and files) in one message. */
export const MAX_ATTACHMENTS = 8;

/** `other` is any file that isn't a PDF or text: sent as it is, for OpenAI to take or reject. */
export type FileKind = 'pdf' | 'text' | 'other';

/** What the model gets from one file. */
export type FilePayload =
	| { kind: 'pdf' | 'other'; /** A `data:<type>;base64,…` URL. */ dataUrl: string }
	| { kind: 'text'; text: string };

export interface PreparedFile {
	id: string;
	name: string;
	kind: FileKind;
	/** The file's size in bytes, for the chip. */
	size: number;
	payload: FilePayload;
}

export class FileError extends Error {
	override name = 'FileError';
}

export interface FileDeps {
	/** The file as text, or rejects. */
	readText(blob: Blob): Promise<string>;
	/** The file as a `data:` URL, or rejects. */
	readDataUrl(blob: Blob): Promise<string>;
}

const TEXT_EXTENSIONS = new Set(
	(
		'txt text md markdown mdx rst adoc org log out csv tsv json jsonl ndjson json5 yaml yml toml ini cfg conf ' +
		'properties xml html htm xhtml css scss sass less svg js mjs cjs jsx ts mts cts tsx svelte vue astro ' +
		'py pyi rb go rs java kt kts scala swift m mm c h cc cpp cxx hpp hh cs fs vb php pl pm lua r jl ' +
		'dart ex exs erl hs clj elm sql graphql gql proto sh bash zsh fish ps1 bat cmd dockerfile makefile ' +
		'gradle tf hcl tex bib diff patch gitignore editorconfig'
	).split(' ')
);

const TEXT_MIME_EXACT = new Set([
	'application/json',
	'application/x-ndjson',
	'application/xml',
	'application/x-yaml',
	'application/yaml',
	'application/toml',
	'application/javascript',
	'application/x-javascript',
	'application/typescript',
	'application/x-sh',
	'application/sql',
	'application/x-httpd-php'
]);

function extensionOf(name: string): string {
	const base = name.split(/[\\/]/).pop()?.toLowerCase() ?? '';
	const dot = base.lastIndexOf('.');
	// "Dockerfile" and "Makefile" have no extension but are text.
	return dot === -1 ? base : base.slice(dot + 1);
}

/** Environment files, private keys and credentials; refused whatever type the browser reports. */
export function isSecretFile(name: string): boolean {
	const base = name.split(/[\\/]/).pop()?.toLowerCase() ?? '';
	return (
		/^\.env($|\.)/.test(base) ||
		/\.(env|pem|key|p12|pfx|ppk|kdbx|jks|keystore)$/.test(base) ||
		/^id_(rsa|dsa|ecdsa|ed25519)(_.*)?$/.test(base) ||
		[
			'.netrc',
			'.npmrc',
			'.pgpass',
			'.pypirc',
			'.htpasswd',
			'.s3cfg',
			'.git-credentials',
			'credentials'
		].includes(base)
	);
}

/**
 * What kind of file this is for sending, or undefined for what goes another way (images) or
 * isn't sent (secrets). Anything else is sent, and OpenAI refuses what it can't read.
 */
export function fileKind(
	file: Pick<File, 'name' | 'type'> & { size?: number }
): FileKind | undefined {
	const type = file.type.toLowerCase();
	const ext = extensionOf(file.name);
	if (isSecretFile(file.name)) return undefined;
	if (type === 'application/pdf' || ext === 'pdf') return 'pdf';
	// `.ts` is also MPEG transport stream video, and some systems report source files as that.
	// A real clip has NUL bytes, so `prepareFile` sends it as a file after all.
	if (
		type.startsWith('video/') &&
		['ts', 'mts', 'cts'].includes(ext) &&
		(file.size ?? 0) <= TEXT_FILE_LIMIT * 4
	) {
		return 'text';
	}
	if (type.startsWith('video/') || type.startsWith('audio/')) return 'other';
	// SVG is an image type, but it is XML text the model reads better as text.
	if (type === 'image/svg+xml' || ext === 'svg') return 'text';
	if (type.startsWith('image/')) return undefined;
	if (type.startsWith('text/') || type.endsWith('+json') || type.endsWith('+xml')) return 'text';
	if (TEXT_MIME_EXACT.has(type) || TEXT_EXTENSIONS.has(ext)) return 'text';
	return 'other';
}

/** Whether a file can be attached at all: anything but a secrets file. */
export const isAttachable = (file: Pick<File, 'name' | 'type'>): boolean =>
	!isSecretFile(file.name);

/** What a chip says about a file. */
export const kindLabel = (kind: FileKind): string =>
	kind === 'pdf' ? 'PDF' : kind === 'text' ? 'Text' : 'File';

/** "12 KB", "1.4 MB". */
export function formatSize(bytes: number): string {
	if (bytes < 1000) return `${bytes} B`;
	if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`;
	return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

/** A plain `type/subtype`; anything else (parameters, odd characters) would break the data URL. */
const SAFE_MIME = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/;
const mimeOf = (file: Pick<File, 'type'>, kind: FileKind): string =>
	kind === 'pdf'
		? 'application/pdf'
		: SAFE_MIME.test(file.type)
			? file.type
			: 'application/octet-stream';

/** The data URL's length for a file of this many bytes (base64 plus the prefix). */
const dataUrlLength = (bytes: number, mime: string) =>
	Math.ceil(bytes / 3) * 4 + `data:${mime};base64,`.length;

/**
 * Reads one file. `budget` is the longest data URL of a PDF or other file the connection
 * takes; text files are split over messages when needed, so they only have the character limit.
 */
export async function prepareFile(
	file: File,
	id: string,
	deps: FileDeps,
	budget: number
): Promise<PreparedFile> {
	const kind = fileKind(file);
	const name = file.name || 'Attachment';
	if (!kind) throw new FileError(`${name} isn't sent: it looks like a secrets file.`);

	async function asData(as: 'pdf' | 'other'): Promise<PreparedFile> {
		const mime = mimeOf(file, as);
		if (dataUrlLength(file.size, mime) > budget) {
			const most = formatSize(Math.floor(((budget - mime.length - 13) / 4) * 3));
			throw new FileError(`${name} is too large to send on this connection (files up to ${most}).`);
		}
		let dataUrl: string;
		try {
			dataUrl = await deps.readDataUrl(file);
		} catch {
			throw new FileError(`Could not read ${name}.`);
		}
		// Browsers label a file with an empty type when the system doesn't know it.
		const comma = dataUrl.indexOf(',');
		const url = `data:${mime};base64,${comma === -1 ? '' : dataUrl.slice(comma + 1)}`;
		if (url.length > budget) throw new FileError(`${name} is too large to send.`);
		return { id, name, kind: as, size: file.size, payload: { kind: as, dataUrl: url } };
	}

	if (kind !== 'text') return asData(kind);
	if (file.size > TEXT_FILE_LIMIT * 4) {
		throw new FileError(
			`${name} is too large to send (text files up to ${TEXT_FILE_LIMIT} characters).`
		);
	}
	let text: string;
	try {
		text = await deps.readText(file);
	} catch {
		throw new FileError(`Could not read ${name}.`);
	}
	// Not text after all (a UTF-16 file, a video named .ts): sent as a file, as it is.
	if (text.includes('\u0000')) return asData('other');
	if (text.length > TEXT_FILE_LIMIT) {
		throw new FileError(
			`${name} is too large to send (text files up to ${TEXT_FILE_LIMIT} characters).`
		);
	}
	if (!text.trim()) throw new FileError(`${name} is empty.`);
	return { id, name, kind, size: file.size, payload: { kind, text } };
}

function readAs(blob: Blob, how: 'readAsText' | 'readAsDataURL'): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
		reader.onerror = () => reject(reader.error ?? new Error('read failed'));
		reader[how](blob);
	});
}

/** The real reader, with the browser's `FileReader`. */
export const browserFileDeps: FileDeps = {
	readText: (blob) => readAs(blob, 'readAsText'),
	readDataUrl: (blob) => readAs(blob, 'readAsDataURL')
};
