// Gathers what prompt assembly needs at Start: both memory documents and the
// summary of the project's previous conversation.
import type { PromptContext, ToolSpec } from '#lib/prompts/assemble.ts';
import { GLOBAL_MEMORY, type Project, type Settings, type Store } from '#lib/store/index.ts';

export async function loadPromptContext(
	store: Store,
	settings: Settings,
	project: Project,
	tools: readonly ToolSpec[],
	warn?: (message: string) => void
): Promise<PromptContext> {
	const read = async <T>(what: string, fn: () => Promise<T>, fallback: T): Promise<T> => {
		try {
			return await fn();
		} catch (e) {
			// A conversation without memory beats no conversation.
			warn?.(`could not read ${what}: ${String(e)}`);
			return fallback;
		}
	};
	const [globalMemory, projectMemory, recap] = await Promise.all([
		read('global memory', async () => (await store.getMemory(GLOBAL_MEMORY)).body, ''),
		read('project memory', async () => (await store.getMemory(project.id)).body, ''),
		read(
			'the last summary',
			async () =>
				(await store.listConversations(project.id)).find((c) => c.endedAt && c.summary?.trim())
					?.summary,
			undefined
		)
	]);
	return { settings, project, globalMemory, projectMemory, recap, tools };
}
