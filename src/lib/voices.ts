// The built-in voices offered in the Voice dropdown. Pure and UI-independent.

/**
 * The voice ids OpenAI documents for its Realtime voices (guides/realtime-conversations).
 * No page lists the GPT-Live voices separately, so this is the documented set, not a verified
 * GPT-Live list: the dropdown also offers "Other" for any id not here, and keeps a saved one.
 */
export const VOICES: readonly string[] = [
	'marin',
	'cedar',
	'alloy',
	'ash',
	'ballad',
	'coral',
	'echo',
	'sage',
	'shimmer',
	'verse'
];

export interface VoiceOptions {
	/** The built-in voices, always the same list. */
	voices: readonly string[];
	/** The current value when it is not one of them (typed earlier, or from another source). */
	current?: string;
}

/** What the voice dropdown offers: the built-in voices, plus the current value when unlisted. */
export function voiceOptions(current: string): VoiceOptions {
	const value = current.trim();
	return { voices: VOICES, current: value && !VOICES.includes(value) ? value : undefined };
}
