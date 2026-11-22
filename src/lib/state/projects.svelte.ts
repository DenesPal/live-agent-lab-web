// Projects for the sidebar and pages.
import { newProject } from '#lib/projects.ts';
import { getStore, type Project } from '#lib/store/index.ts';
import { conversations } from './conversations.svelte.ts';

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

	async remove(id: string): Promise<void> {
		await getStore().deleteProject(id);
		await Promise.all([this.refresh(), conversations.refresh()]);
	}
}

export const projects = new ProjectsState();
