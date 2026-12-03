// Builds the `session` object for POST /v1/live/sessions at Start: the short
// voice prompt, the detailed backend prompt and the Responses delegation
// (docs/architecture.md §7, docs/gpt-live-protocol.md §2). Pure.
import type { JsonObject, LiveSessionConfig } from '#lib/live/index.ts';
import type { Project, Settings } from '#lib/store/index.ts';
import { BACKEND_INTRO, oneLine, reposBody, section, toolsBody, userText } from './backend';
import { RESPONSES_PROMPTS } from './responses-delegation';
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

/**
 * The parts of the prompts and of the session config that depend on how the voice model hands
 * work to a backend (#137). One per delegation mode; `RESPONSES_PROMPTS` is today's.
 */
export interface DelegationPrompts {
	/** For the voice prompt: how typed text and pasted images reach the user's answer. */
	voiceTypedInput: string;
	/** For the backend prompt: the same, from the backend's side. */
	backendTypedInput: string;
	/** For the backend prompt: what else the mode changes about how requests reach the backend. */
	backendContext?: string;
	/** The `delegation` block of the session config; `instructions` is the backend prompt. */
	delegation(ctx: PromptContext, instructions: string): JsonObject;
}

/** Longest recap put in the voice prompt, in characters. */
export const RECAP_LIMIT = 800;

const join = (parts: (string | false | undefined)[]) =>
	parts
		.map((p) => (p || '').trim())
		.filter(Boolean)
		.join('\n\n');

export function voicePrompt(
	ctx: PromptContext,
	mode: DelegationPrompts = RESPONSES_PROMPTS
): string {
	const recap = ctx.recap?.trim();
	const instructions = ctx.settings.globalInstructions.trim();
	const projectInstructions = ctx.project.instructions.trim();
	return join([
		VOICE_INTRO,
		languageLine(ctx.settings.conversationLanguage),
		VOICE_STYLE,
		mode.voiceTypedInput,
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

export function backendPrompt(
	ctx: PromptContext,
	mode: DelegationPrompts = RESPONSES_PROMPTS
): string {
	const name = oneLine(ctx.project.name);
	return join([
		BACKEND_INTRO,
		mode.backendTypedInput,
		mode.backendContext,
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

export function assembleSessionConfig(
	ctx: PromptContext,
	mode: DelegationPrompts = RESPONSES_PROMPTS
): LiveSessionConfig {
	const config: LiveSessionConfig = {
		model: ctx.settings.voiceModel,
		instructions: voicePrompt(ctx, mode),
		delegation: mode.delegation(ctx, backendPrompt(ctx, mode))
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
