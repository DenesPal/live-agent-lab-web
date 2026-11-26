// Conversation languages offered in the settings dropdowns (#127).
// The stored value is the English name: it goes into the prompt as "Speak <name>".

export const DEFAULT_LANGUAGE = 'English';

/** The languages offered, in the order shown. */
export const LANGUAGES: readonly string[] = [
	'English',
	'Hungarian',
	'German',
	'French',
	'Spanish',
	'Italian',
	'Portuguese',
	'Dutch',
	'Polish',
	'Czech',
	'Slovak',
	'Romanian',
	'Bulgarian',
	'Croatian',
	'Serbian',
	'Greek',
	'Turkish',
	'Russian',
	'Ukrainian',
	'Swedish',
	'Danish',
	'Norwegian',
	'Finnish',
	'Arabic',
	'Hebrew',
	'Hindi',
	'Chinese',
	'Japanese',
	'Korean',
	'Indonesian',
	'Vietnamese',
	'Thai'
];

/**
 * The dropdown's choices. A saved value that isn't in the list (free text from before the
 * dropdown) is kept as an extra first choice, so opening Settings doesn't change it.
 */
export function languageChoices(current: string): string[] {
	const c = current.trim();
	return c && !LANGUAGES.includes(c) ? [c, ...LANGUAGES] : [...LANGUAGES];
}
