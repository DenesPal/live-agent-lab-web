// The part of the backend's answer the voice model hears (#138). GPT-Live limits one
// `session.commentary.append` to 500 tokens, and the user reads the full answer on screen, so
// the voice gets the answer's first paragraph (the prompt asks for a spoken lead there), cleaned
// of Markdown and links, and told that more is on screen.

/** Most characters of one spoken result: 500 tokens is about 2,000 characters in English, less in other languages. */
export const SPOKEN_LIMIT = 1000;

/** A paragraph as plain text: no emphasis marks, code ticks, link targets, bare URLs or list markers. */
function plain(paragraph: string): string {
	return paragraph
		.replace(/```[a-z0-9_-]*\n?/gi, '')
		.replace(/^\s{0,3}#{1,6}\s+/gm, '')
		.replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '')
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/https?:\/\/\S+/g, '')
		.replace(/(\*\*|__|`|~~)/g, '')
		.replace(/\s+/g, ' ')
		.trim();
}

/** Cuts at the last sentence end within `limit`, else at the last space; adds an ellipsis. */
function cut(text: string, limit: number): string {
	if (text.length <= limit) return text;
	const head = text.slice(0, limit);
	const sentence = Math.max(
		head.lastIndexOf('. '),
		head.lastIndexOf('! '),
		head.lastIndexOf('? '),
		head.lastIndexOf('… ')
	);
	if (sentence > limit / 2) return head.slice(0, sentence + 1);
	const space = head.lastIndexOf(' ');
	return `${head.slice(0, space > limit / 2 ? space : limit - 1).trimEnd()}…`;
}

export interface SpokenResult {
	/** What the voice model is given; empty when the answer holds nothing speakable. */
	lead: string;
	/** The answer says more than the lead (so the voice can point to the screen). */
	more: boolean;
}

export function speakableLead(answer: string, limit: number = SPOKEN_LIMIT): SpokenResult {
	const paragraphs = answer
		.split(/\n\s*\n/)
		.map((p) => p.trim())
		.filter(Boolean);
	if (paragraphs.length === 0) return { lead: '', more: false };
	const lead = cut(plain(paragraphs[0]), limit);
	// Clean text of the first paragraph that was cut off also means there is more to read.
	const cutOff = plain(paragraphs[0]).length > lead.length;
	return { lead, more: paragraphs.length > 1 || cutOff };
}

/** Most UTF-8 bytes of one spoken result: about 500 tokens even for scripts that use a token per character. */
export const SPOKEN_BYTES = 1500;

/** `text` cut to at most `max` UTF-8 bytes, on a character boundary. */
export function clipBytes(text: string, max: number = SPOKEN_BYTES): string {
	const encoder = new TextEncoder();
	if (encoder.encode(text).length <= max) return text;
	let out = '';
	let used = 0;
	for (const ch of text) {
		const size = encoder.encode(ch).length;
		if (used + size > max - 3) break;
		out += ch;
		used += size;
	}
	return `${out.trimEnd()}…`;
}
