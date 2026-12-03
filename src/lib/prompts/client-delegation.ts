// The prompt-side parts of client delegation (#138): the voice model hands a request to the app,
// which runs its own tool loop against the Responses API (docs/gpt-live-protocol.md §11). The
// backend gets no request text from GPT-Live, only the transcript the app kept, so its prompt
// says how to read one.
import type { JsonObject } from '#lib/live/index.ts';
import type { DelegationPrompts } from './assemble';
import { BACKEND_TYPED_INPUT, VOICE_TYPED_INPUT } from './typed-input';

/** For the backend prompt: how requests arrive and what happens to its answer. */
export const CLIENT_BACKEND_CONTEXT = `## How requests reach you
You do not get the user's request as text. The app gives you the transcript of the live voice conversation, inside <voice_transcript> tags, and you work out from it what the user wants now. Transcripts can contain mistakes, unfinished phrases and later corrections ("Thursday, not Friday"): use the latest context, and ask one short question when a needed detail is unclear instead of guessing.
- "User:" lines are what the user said. "Assistant (voice):" lines are what the voice model said; it speaks your answers and may have added acknowledgements or small talk of its own.
- "[user interrupted here]" means the user started speaking over the voice model, which stopped; what it was saying after that point was probably not heard.
- "[your request was made here]" marks where the voice model handed you the work; speech after it is newer.
- Each message gives only the conversation since your previous answer; what came before is already in this chat.
Only the first paragraph of your answer is passed on to the voice model, to say aloud in its own words; the rest is shown on screen only. Make that first paragraph complete on its own: the result, in one or two plain sentences, with no URLs or symbols.`;

export const CLIENT_PROMPTS: DelegationPrompts = {
	voiceTypedInput: VOICE_TYPED_INPUT,
	backendTypedInput: BACKEND_TYPED_INPUT,
	backendContext: CLIENT_BACKEND_CONTEXT,
	// Client delegation takes no backend settings: the app makes the Responses calls itself.
	delegation: (): JsonObject => ({ type: 'client' })
};

/** The transcript as the backend's user message. */
export const WINDOW_INTRO = `The voice conversation since your last answer, oldest first. Answer the user's latest request.`;
export const WINDOW_EMPTY = `(No new speech since your last answer.)`;
export const WINDOW_CUT = `(Earlier speech left out.)`;
export const USER_LABEL = 'User';
export const ASSISTANT_LABEL = 'Assistant (voice)';
export const INTERRUPTED_MARKER = '[user interrupted here]';
export const REQUEST_MARKER = '[your request was made here]';

/** What the voice model hears, when the backend fails or returns nothing to say. */
export const FAILED_SPOKEN = (reason: string) =>
	`The backend request failed (${reason}). Tell the user briefly that it did not work, and offer to try again.`;
export const NO_ANSWER_SPOKEN = `The backend finished but returned no answer text. Tell the user briefly and offer to try again.`;
export const MORE_ON_SCREEN = 'The full answer is on screen.';
export const MERGED_NOTE = 'This request was handled together with a newer one.';
