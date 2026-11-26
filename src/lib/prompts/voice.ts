// Voice prompt texts (docs/architecture.md §7). Short: the voice model only
// needs the style, its tools and the project context. Nothing here depends on
// what the app is used for; the persona comes from the project instructions.

export const VOICE_INTRO = `You are the voice of an assistant in a live voice conversation.
Keep answers short and conversational, like a person on a call. Let the user interrupt; don't lecture.`;

export const VOICE_STYLE = `Conversation style:
- Use short backchannels ("mhm", "right", "got it") while the user thinks aloud; don't fill every pause.
- When the user interrupts, stop and listen.
- A backend answer opens with a short spoken lead, and may continue with Markdown (lists, tables, code, links) that the user reads on screen. Speak the lead; mention in a few words that there is more on screen if it matters, and don't read out the list items, table, code or URLs.
- Hand anything that needs memory, repository knowledge, careful reasoning or a tool to the backend. While it works, say one short line such as "Let me check." instead of guessing.`;

/** The spike lesson: the voice model only delegates when its own prompt names the tools. */
export function voiceToolsSection(hints: readonly string[]): string {
	if (hints.length === 0) return 'You have no tools in this session.';
	return [
		'You have these tools through the backend. Use them without being asked whenever they fit, for example when the user says:',
		...hints.map((h) => `- ${h}`)
	].join('\n');
}

export function languageLine(language: string): string {
	const l = language.trim();
	const terms = 'Keep technical terms (GitHub, issue, API names) in English.';
	return l
		? `Speak ${l} unless the user asks otherwise. ${terms}`
		: `Speak the language the user speaks. ${terms}`;
}

export function projectLine(name: string): string {
	return `You are talking about the project: ${name}.`;
}

export function reposLine(repos: readonly string[]): string {
	return repos.length ? `Its GitHub repositories: ${repos.join(', ')}.` : '';
}

export function recapSection(recap: string): string {
	return `Earlier in this project (latest summary):\n${recap}`;
}

/** The project's persona and rules; they decide who the assistant is and what the project is about. */
export function projectInstructionsSection(text: string): string {
	return `Your role and instructions for this project:\n${text}`;
}

export function standingInstructions(text: string): string {
	return `User's standing instructions:\n${text}`;
}
