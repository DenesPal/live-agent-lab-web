// Pure helpers around Settings. UI-independent and unit-tested.
import { DEFAULT_LANGUAGE } from '#lib/languages.ts';
import { withValidChoices, type Settings } from '#lib/store/index.ts';

/** Settings fields that hold text. */
type TextKey = { [K in keyof Settings]: string extends Settings[K] ? K : never }[keyof Settings];

/**
 * Trims every text field, drops trailing slashes from the API base and falls back to the
 * default conversation language when it is blank.
 */
export function normalizeSettings(s: Settings): Settings {
	const out = { ...s };
	for (const key of Object.keys(out) as (keyof Settings)[]) {
		const value = out[key];
		if (typeof value === 'string') out[key as TextKey] = value.trim();
	}
	out.apiBase = out.apiBase.replace(/\/+$/, '');
	if (!out.conversationLanguage) out.conversationLanguage = DEFAULT_LANGUAGE;
	return withValidChoices(out);
}

/** What is still missing before a session can start; empty when ready. */
export function missingForSession(s: Settings): string[] {
	const missing: string[] = [];
	if (!s.openaiKey.trim()) missing.push('OpenAI API key');
	if (!s.voiceModel.trim()) missing.push('voice model');
	if (!s.apiBase.trim()) missing.push('API base URL');
	return missing;
}

/** Why the API base URL can't be used, or undefined when it can. The key is sent there. */
export function apiBaseProblem(apiBase: string): string | undefined {
	let url: URL;
	try {
		url = new URL(apiBase);
	} catch {
		return 'The API base URL is not a valid URL.';
	}
	const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
	if (url.protocol === 'https:' || (url.protocol === 'http:' && local)) return undefined;
	return 'The API base URL must use https (http only for localhost), because your key is sent there.';
}
