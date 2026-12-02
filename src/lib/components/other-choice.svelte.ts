// The "Other…" choice shared by the dropdowns that also take a value that isn't in their list
// (ModelSelect, VoiceSelect): which option the select shows, and when the typed-id field is open.

/**
 * The value of the "Other…" option. It starts with a control character, so no model or voice id
 * (nor anything a user could save) can equal it and make a saved value look like "Other".
 */
export const OTHER = '\u001fother';

export interface OtherChoiceSource {
	/** The current value of the field. */
	value: () => string;
	setValue: (next: string) => void;
	/**
	 * Bumped by the page when it replaces the field with the saved values (Save, Clear all, another
	 * project), so "Other…" closes even when the value is the same string as before.
	 */
	revision: () => number;
}

/** Call while initialising a component; it registers an effect. */
export function createOtherChoice(source: OtherChoiceSource) {
	/** The user chose "Other…": a field to type an id that isn't in the list is open. */
	let typing = $state(false);
	/** The value as this helper last set it; any other change comes from outside. */
	let own = source.value();
	let seen = source.revision();

	$effect.pre(() => {
		const value = source.value();
		const revision = source.revision();
		if (value !== own || revision !== seen) {
			own = value;
			seen = revision;
			typing = false;
		}
	});

	return {
		get typing() {
			return typing;
		},
		/** The option the select shows: "Other…" while typing, else the (trimmed) value. */
		get selected() {
			return typing ? OTHER : source.value().trim();
		},
		/** The select changed to `next`. */
		choose(next: string) {
			typing = next === OTHER;
			if (!typing) source.setValue((own = next));
		},
		/** The id field changed. */
		type(next: string) {
			source.setValue((own = next));
		}
	};
}
