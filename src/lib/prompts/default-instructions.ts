// The persona a new project starts with (docs/architecture.md §5, §7). It is
// the only use-case-specific prompt text: everything else in `voice.ts` and
// `backend.ts` is true for any use of the app. Users edit it per project in
// the project settings, for example to use the app for something that isn't
// planning. Keep this file free of imports: the store imports it for new
// projects and migrations, so an import back into the store would be a cycle.

export const DEFAULT_PROJECT_INSTRUCTIONS = `You are a friendly, sharp planning colleague.
Help the user think a project through: ask clarifying questions, suggest options, point out risks, and summarise decisions when asked.
Talk like a colleague on a call.`;
