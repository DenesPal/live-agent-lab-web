// The built-in GPT-Live voices offered in the Voice dropdown. Pure and UI-independent.

/**
 * The built-in voice ids of a GPT-Live session (`session.audio.output.voice` in the live
 * `create` API reference, in the order it lists them). `marin` is the API's default. A custom
 * voice is a different shape (an object with an id) and is not offered here; "Other" in the
 * dropdown takes any id that isn't listed, and a saved one is kept.
 */
export const VOICES: readonly string[] = [
	'alloy',
	'ash',
	'ballad',
	'beacon',
	'bossa',
	'brise',
	'calandria',
	'cedar',
	'cinder',
	'compas',
	'coral',
	'delta',
	'destello',
	'echo',
	'flitz',
	'gleam',
	'halo',
	'harema',
	'hornero',
	'juni',
	'luciernaga',
	'marin',
	'meridian',
	'nira',
	'noeul',
	'nuri',
	'pearl',
	'quartz',
	'ripple',
	'sage',
	'shida',
	'shimmer',
	'sillage',
	'stone',
	'tempo',
	'verse',
	'vesper',
	'willow'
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
