// Never log keys or tokens (AGENTS.md). Use these in any debug output.

const SECRET_PATTERN =
	/\b(sk-[A-Za-z0-9_-]{8,}|github_pat_[A-Za-z0-9_]{8,}|gh[pousr]_[A-Za-z0-9]{8,})/g;

/** Shows only the last four characters: `sk-…abcd`. Empty stays empty. */
export function redactSecret(secret: string): string {
	if (!secret) return '';
	if (secret.length <= 8) return '…';
	const prefix = secret.startsWith('sk-')
		? 'sk-'
		: secret.startsWith('github_pat_')
			? 'github_pat_'
			: '';
	return `${prefix}…${secret.slice(-4)}`;
}

/** Replaces anything that looks like an OpenAI key or GitHub token in text. */
export function redactText(text: string): string {
	return text.replace(SECRET_PATTERN, (m) => redactSecret(m));
}
