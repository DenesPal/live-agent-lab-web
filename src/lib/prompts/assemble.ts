// Builds the `session` object for POST /v1/live/sessions at Start: the short
// voice prompt, the detailed backend prompt and the Responses delegation
// (docs/architecture.md §7, docs/gpt-live-protocol.md §2). Pure.
import type { JsonObject, LiveSessionConfig } from '#lib/live/index.ts';
import type { Project, Settings } from '#lib/store/index.ts';
import { BACKEND_INTRO, oneLine, reposBody, section, toolsBody, userText } from './backend';
import { BACKEND_TYPED_INPUT, VOICE_TYPED_INPUT } from './typed-input';
import {
	VOICE_INTRO,
	VOICE_STYLE,
	languageLine,
	projectInstructionsSection,
	projectLine,
	recapSection,
	reposLine,
	standingInstructions,
	voiceToolsSection
} from './voice';

/** A tool offered to the backend, with the lines that tell each model about it. */
export interface ToolSpec {
	/** The Responses API tool definition (function, MCP or built-in). */
	definition: JsonObject;
	/** For the voice prompt: the tool and the phrases that should trigger it. */
	voiceHint: string;
	/** For the backend prompt: how to use the tool well. */
	backendHint: string;
	/** Works on the project's repositories: the voice prompt then names them. */
	usesRepos?: boolean;
}

export interface PromptContext {
	/** Effective settings (project overrides already applied). */
	settings: Settings;
	project: Project;
	globalMemory: string;
	projectMemory: string;
	/** Summary of the project's previous conversation, if any. */
	recap?: string;
	tools: readonly ToolSpec[];
}

/** Longest recap put in the voice prompt, in characters. */
export const RECAP_LIMIT = 800;

const join = (parts: (string | false | undefined)[]) =>
	parts
		.map((p) => (p || '').trim())
		.filter(Boolean)
		.join('\n\n');

export function voicePrompt(ctx: PromptContext): string {
	const recap = ctx.recap?.trim();
	const instructions = ctx.settings.globalInstructions.trim();
	const projectInstructions = ctx.project.instructions.trim();
	return join([
		VOICE_INTRO,
		languageLine(ctx.settings.conversationLanguage),
		VOICE_STYLE,
		VOICE_TYPED_INPUT,
		// Tools that belong together (the two whiteboard tools) share one line.
		voiceToolsSection([...new Set(ctx.tools.map((t) => t.voiceHint))]),
		// The persona lives here, so the voice model needs it as much as the backend does.
		projectInstructions &&
			projectInstructionsSection(userText('project_instructions', projectInstructions)),
		projectLine(oneLine(ctx.project.name)),
		// Only when a tool can reach them; otherwise the voice would promise what the backend can't do.
		ctx.tools.some((t) => t.usesRepos) && reposLine(ctx.project.repos.map(oneLine)),
		// Kept in the voice prompt too: they often shape how to speak ("be brief").
		instructions && standingInstructions(userText('standing_instructions', instructions)),
		recap && recapSection(userText('recap', clip(recap, RECAP_LIMIT)))
	]);
}

export function backendPrompt(ctx: PromptContext): string {
	const name = oneLine(ctx.project.name);
	return join([
		BACKEND_INTRO,
		BACKEND_TYPED_INPUT,
		section(
			"User's standing instructions",
			userText('standing_instructions', ctx.settings.globalInstructions)
		),
		section(`Project: ${name}`, userText('project_instructions', ctx.project.instructions)),
		section('Repositories', reposBody(ctx.project.repos)),
		section('Memory (global)', userText('global_memory', ctx.globalMemory)),
		section(`Memory (project ${name})`, userText('project_memory', ctx.projectMemory)),
		section('Tools', toolsBody(ctx.tools.map((t) => t.backendHint)))
	]);
}

export function assembleSessionConfig(ctx: PromptContext): LiveSessionConfig {
	const responses: JsonObject = {
		model: ctx.settings.reasoningModel,
		instructions: backendPrompt(ctx)
	};
	// The spike always sent tools; with none, leave the tool fields out rather than send `[]`.
	if (ctx.tools.length > 0) {
		responses.tools = ctx.tools.map((t) => t.definition);
		responses.tool_choice = 'auto';
		responses.parallel_tool_calls = false;
	}
	const config: LiveSessionConfig = {
		model: ctx.settings.voiceModel,
		instructions: voicePrompt(ctx),
		delegation: { type: 'responses', responses }
	};
	// GPT-Live takes the voice at `session.audio.output.voice` (docs/gpt-live-protocol.md §2);
	// a top-level `session.voice` is rejected with HTTP 400. Left out when empty: provider default.
	const voice = ctx.settings.voice.trim();
	if (voice) config.audio = { output: { voice } };
	return config;
}

function clip(text: string, limit: number): string {
	return text.length <= limit ? text : `${text.slice(0, limit - 1).trimEnd()}…`;
}
