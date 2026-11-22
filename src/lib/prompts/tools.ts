// What each model is told about each tool (docs/architecture.md §7–8). The
// voice lines name the trigger phrases: the voice model only delegates to a
// tool its own prompt names (spike lesson, docs/gpt-live-protocol.md §3).

export const SAVE_MEMORY = {
	description:
		"Save a fact, decision or note to memory. Use scope 'project' unless the user explicitly asks for global memory.",
	textDescription: 'What to remember, one short statement.',
	voiceHint:
		'save_memory: whenever the user says "remember…", "note that…", "don\'t forget…" or "jegyezd meg…" (project memory), or "remember this globally / for every project" (global memory).',
	backendHint:
		'save_memory: one short, self-contained statement per call. scope "project" by default; "global" only when the user explicitly asks for global memory or for every project. Don\'t save what memory already says. Confirm in a few words afterwards.'
};

export const GITHUB = {
	voiceHint:
		'GitHub (the project\'s repositories): whenever the user asks about issues or files, e.g. "list my open issues", "what does issue 12 say", "read the README", "create an issue called…", "add a comment to…". You do have GitHub access through the backend; never say you can\'t reach it.',
	backendHint:
		'GitHub MCP tools: list, read, search, create and update issues and comments, read files. Use only the repositories listed above, by their exact owner/name; with several, use the first unless the user names another (do not ask which). "My issues" means this project\'s issues, not issues assigned to the user. Create or change an issue only when the user asks for it, and say its number afterwards. Read files instead of guessing their content.'
};
