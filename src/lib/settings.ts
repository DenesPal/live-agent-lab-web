// Pure helpers around Settings. UI-independent and unit-tested.
import type { Settings } from '#lib/store/index.ts';

/** Trims every field and drops trailing slashes from the API base. */
export function normalizeSettings(s: Settings): Settings {
	const out = { ...s };
	for (const key of Object.keys(out) as (keyof Settings)[]) {
		out[key] = out[key].trim();
	}
	out.apiBase = out.apiBase.replace(/\/+$/, '');
	return out;
}

/** What is still missing before a session can start; empty when ready. */
export function missingForSession(s: Settings): string[] {
	const missing: string[] = [];
	if (!s.openaiKey.trim()) missing.push('OpenAI API key');
	if (!s.voiceModel.trim()) missing.push('voice model');
	if (!s.apiBase.trim()) missing.push('API base URL');
	return missing;
}
