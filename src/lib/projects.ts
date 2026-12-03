// Pure project helpers. Effective settings = project override ?? global default.
import { DEFAULT_PROJECT_INSTRUCTIONS } from '#lib/prompts/default-instructions.ts';
import type { Project, Settings } from '#lib/store/index.ts';

/** Global settings with the project's overrides applied (blank overrides are ignored). */
export function effectiveSettings(settings: Settings, project: Project | undefined): Settings {
	const pick = (override: string | undefined, fallback: string) =>
		override !== undefined && override.trim() !== '' ? override.trim() : fallback;
	return {
		...settings,
		reasoningModel: pick(project?.reasoningModel, settings.reasoningModel),
		conversationLanguage: pick(project?.conversationLanguage, settings.conversationLanguage),
		webSearch: project?.webSearch ?? settings.webSearch,
		whiteboard: project?.whiteboard ?? settings.whiteboard,
		delegationMode: project?.delegationMode ?? settings.delegationMode
	};
}

/** Parses repos from free text: `owner/name` per line or comma separated; drops junk and duplicates. */
export function parseRepos(text: string): string[] {
	const repos = text
		.split(/[\s,]+/)
		.map((r) =>
			r
				.trim()
				.replace(/^https?:\/\/github\.com\//i, '')
				.replace(/\.git$/i, '')
				.replace(/\/+$/, '')
		)
		.filter((r) => /^[\w.-]+\/[\w.-]+$/.test(r));
	return [...new Set(repos)];
}

export function newProject(id: string, name: string, now: number): Project {
	return {
		id,
		name: name.trim() || 'Untitled project',
		repos: [],
		instructions: DEFAULT_PROJECT_INSTRUCTIONS,
		createdAt: now
	};
}
