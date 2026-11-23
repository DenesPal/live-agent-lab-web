// Projects for the sidebar and pages.
import { liveConversationIds } from '#lib/conversation/locks.ts';
import { newProject } from '#lib/projects.ts';
import { getStore, StoreError, type Project } from '#lib/store/index.ts';
import { conversations } from './conversations.svelte.ts';
import { live } from './live.svelte.ts';
import { memory } from './memory.svelte.ts';

function newId(): string {
	return typeof crypto !== 'undefined' && 'randomUUID' in crypto
		? crypto.randomUUID()
		: `p_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

class ProjectsState {
	list = $state.raw<Project[]>([]);
	loaded = $state(false);

	async refresh(): Promise<void> {
		this.list = await getStore().listProjects();
		this.loaded = true;
	}

	get(id: string): Project | undefined {
		return this.list.find((p) => p.id === id);
	}

	async create(name = 'New project'): Promise<Project> {
		const project = newProject(newId(), name, Date.now());
		await getStore().saveProject(project);
		await this.refresh();
		return project;
	}

	async save(project: Project): Promise<void> {
		await getStore().saveProject(project);
		await this.refresh();
	}

	/** Deletes the project with its conversations; refuses while one of them is live in any tab. */
	async remove(id: string): Promise<void> {
		const store = getStore();
		const running = await liveConversationIds();
		if ((await store.listConversations(id)).some((c) => running.has(c.id))) {
			throw new StoreError('A conversation in this project is running. Stop it first.');
		}
		live.cancelSummary(id);
		await store.deleteProject(id);
		if (live.projectId === id) live.reset();
		memory.forget(id);
		await Promise.all([this.refresh(), conversations.refresh()]);
	}
}

export const projects = new ProjectsState();
