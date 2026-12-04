// In-memory Store, for tests and as a fallback when IndexedDB is unavailable.
/* eslint-disable @typescript-eslint/require-await -- synchronous implementation of an async interface */
import {
	byDrafted,
	byShown,
	byNewest,
	byStart,
	toPlain,
	withDefaults,
	withUiDefaults,
	defaultProject,
	emptyMemory,
	addToTotals,
	emptyUsageTotals,
	type Conversation,
	type IssueCard,
	type IssueDraft,
	type Memory,
	type Project,
	type Settings,
	type Store,
	type ToolCall,
	type TranscriptFragment,
	type UiPrefs,
	type UsageTotals
} from './types';

export function createMemoryStore(): Store {
	let settings: Partial<Settings> | undefined;
	let uiPrefs: Partial<UiPrefs> | undefined;
	const projects = new Map<string, Project>();
	const conversations = new Map<string, Conversation>();
	const fragments = new Map<string, TranscriptFragment>();
	/** Every collection, so clearAll can't miss one added later. */
	const memories = new Map<string, Memory>();
	const toolCalls = new Map<string, ToolCall>();
	const drafts = new Map<string, IssueDraft>();
	const issueCards = new Map<string, IssueCard>();
	let totals: UsageTotals | undefined;
	const collections: Map<string, unknown>[] = [
		projects,
		conversations,
		fragments,
		memories,
		toolCalls,
		drafts,
		issueCards
	];
	const callKey = (conversationId: string, callId: string) => `${conversationId}\u0000${callId}`;
	const dropConversation = (id: string) => {
		conversations.delete(id);
		for (const [key, f] of fragments) if (f.conversationId === id) fragments.delete(key);
		for (const [key, t] of toolCalls) if (t.conversationId === id) toolCalls.delete(key);
		for (const [key, d] of drafts) if (d.conversationId === id) drafts.delete(key);
		for (const [key, c] of issueCards) if (c.conversationId === id) issueCards.delete(key);
	};
	const fragmentKey = (conversationId: string, seq: number) => `${conversationId}\u0000${seq}`;

	return {
		async getSettings() {
			return withDefaults(settings && toPlain(settings));
		},
		async saveSettings(s) {
			settings = toPlain(s);
		},
		async getUiPrefs() {
			return withUiDefaults(uiPrefs && toPlain(uiPrefs));
		},
		async saveUiPrefs(prefs) {
			uiPrefs = toPlain(prefs);
		},
		async listProjects() {
			if (projects.size === 0) projects.set(defaultProject().id, defaultProject());
			return [...projects.values()]
				.sort((a, b) => a.createdAt - b.createdAt)
				.map((p) => toPlain(p));
		},
		async getProject(id) {
			const p = projects.get(id);
			return p && toPlain(p);
		},
		async saveProject(p) {
			projects.set(p.id, toPlain(p));
		},
		async deleteProject(id) {
			projects.delete(id);
			memories.delete(id);
			for (const c of [...conversations.values()]) if (c.projectId === id) dropConversation(c.id);
		},
		async listConversations(projectId) {
			return [...conversations.values()]
				.filter((c) => projectId === undefined || c.projectId === projectId)
				.sort(byNewest)
				.map((c) => toPlain(c));
		},
		async getConversation(id) {
			const c = conversations.get(id);
			return c && toPlain(c);
		},
		async saveConversation(c) {
			conversations.set(c.id, toPlain(c));
		},
		async updateConversation(id, patch) {
			const current = conversations.get(id);
			if (!current) return undefined;
			const next = toPlain({ ...current, ...patch, id });
			conversations.set(id, next);
			return toPlain(next);
		},
		async deleteConversation(id) {
			dropConversation(id);
		},
		async saveDraft(draft) {
			drafts.set(callKey(draft.conversationId, draft.id), toPlain(draft));
		},
		async listDrafts(conversationId) {
			return [...drafts.values()]
				.filter((d) => d.conversationId === conversationId)
				.sort(byDrafted)
				.map((d) => toPlain(d));
		},
		async saveIssueCard(card) {
			issueCards.set(callKey(card.conversationId, card.id), toPlain(card));
		},
		async listIssueCards(conversationId) {
			return [...issueCards.values()]
				.filter((c) => c.conversationId === conversationId)
				.sort(byShown)
				.map((c) => toPlain(c));
		},
		async saveToolCall(call) {
			toolCalls.set(callKey(call.conversationId, call.callId), toPlain(call));
		},
		async listToolCalls(conversationId) {
			return [...toolCalls.values()]
				.filter((t) => t.conversationId === conversationId)
				.sort(byStart)
				.map((t) => toPlain(t));
		},
		async saveFragment(f) {
			if (!Number.isInteger(f.seq)) throw new TypeError('seq must be an integer');
			fragments.set(fragmentKey(f.conversationId, f.seq), toPlain(f));
		},
		async listFragments(conversationId) {
			return [...fragments.values()]
				.filter((f) => f.conversationId === conversationId)
				.sort((a, b) => a.seq - b.seq)
				.map((f) => toPlain(f));
		},
		async getMemory(scope) {
			const m = memories.get(scope);
			return m ? toPlain(m) : emptyMemory(scope);
		},
		async saveMemory(m) {
			memories.set(m.scope, toPlain(m));
		},
		async updateMemory(scope, update, now) {
			const next: Memory = {
				scope,
				body: update(memories.get(scope)?.body ?? ''),
				updatedAt: now
			};
			memories.set(scope, toPlain(next));
			return toPlain(next);
		},
		async getUsageTotals() {
			return totals ? toPlain(totals) : emptyUsageTotals();
		},
		async addUsageTotals(delta, now, conversationId) {
			const conversation =
				conversationId === undefined ? undefined : conversations.get(conversationId);
			if (!conversation?.usageCounted) {
				totals = addToTotals(totals ?? emptyUsageTotals(), delta, now);
				if (conversation)
					conversations.set(conversation.id, { ...conversation, usageCounted: true });
			}
			return toPlain(totals ?? emptyUsageTotals());
		},
		async resetUsageTotals(now) {
			totals = emptyUsageTotals(now);
			return toPlain(totals);
		},
		async clearAll() {
			settings = undefined;
			uiPrefs = undefined;
			totals = undefined;
			for (const c of collections) c.clear();
		}
	};
}
