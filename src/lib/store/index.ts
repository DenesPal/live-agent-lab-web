// The app's Store. Components import `getStore()` and the types from here.
import { createIndexedDbStore } from './indexeddb';
import { createMemoryStore } from './memory';
import type { Store } from './types';

export {
	DEFAULT_PROJECT_ID,
	DELEGATION_MODES,
	DEFAULT_SETTINGS,
	DEFAULT_UI_PREFS,
	SIDEBAR_WIDTH_DEFAULT,
	SIDEBAR_WIDTH_MAX,
	SIDEBAR_WIDTH_MIN,
	clampSidebarWidth,
	defaultProject,
	emptyMemory,
	emptyUsageTotals,
	GLOBAL_MEMORY,
	StoreError,
	withUiDefaults,
	withValidChoices,
	type Conversation,
	type DelegationModeName,
	type IssueCard,
	type IssueDraft,
	type JsonValue,
	type Memory,
	type MemoryScope,
	type Project,
	type ServiceTier,
	type Settings,
	type Speaker,
	type ToolCall,
	type TokenUsage,
	type UiPrefs,
	type UsageDelta,
	type UsageTotals,
	type VoiceTotal,
	type ToolCallStatus,
	type Store,
	type TranscriptFragment
} from './types';

let store: Store | undefined;

/** IndexedDB in the browser; in-memory where IndexedDB doesn't exist. */
export function getStore(): Store {
	store ??= typeof indexedDB === 'undefined' ? createMemoryStore() : createIndexedDbStore();
	return store;
}

/** Tests only: replace the app's store. */
export function setStoreForTesting(s: Store | undefined): void {
	store = s;
}
