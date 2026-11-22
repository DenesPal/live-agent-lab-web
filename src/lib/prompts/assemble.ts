// Builds the `session` object for POST /v1/live/sessions at Start: the short
// voice prompt, the detailed backend prompt and the Responses delegation
// (docs/architecture.md §7, docs/gpt-live-protocol.md §2). Pure.
import type { JsonObject, LiveSessionConfig } from '#lib/live/index.ts';
import type { Project, Settings } from '#lib/store/index.ts';
import { BACKEND_INTRO, reposBody, section, toolsBody } from './backend';
import {
	DEFAULT_VOICE_PROMPT,
	VOICE_STYLE,
	languageLine,
	projectLine,
	recapSection,
	standingInstructions,
	voiceToolsSection
} from './voice';

/** A tool offered to the backend, with the lines that tell each model about it. */
export interface ToolSpec {
	/** The Responses API tool definition (function or MCP). */
	definition: JsonObject;
	/** For the voice prompt: the tool and the phrases that should trigger it. */
	voiceHint: string;
	/** For the backend prompt: how to use the tool well. */
	backendHint: string;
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
	return join([
		DEFAULT_VOICE_PROMPT,
		languageLine(ctx.settings.conversationLanguage),
		VOICE_STYLE,
		voiceToolsSection(ctx.tools.map((t) => t.voiceHint)),
		projectLine(ctx.project.name),
		// Kept in the voice prompt too: they often shape how to speak ("be brief").
		ctx.settings.globalInstructions.trim() &&
			standingInstructions(ctx.settings.globalInstructions.trim()),
		recap && recapSection(clip(recap, RECAP_LIMIT))
	]);
}

export function backendPrompt(ctx: PromptContext): string {
	return join([
		BACKEND_INTRO,
		section("User's standing instructions", ctx.settings.globalInstructions),
		section(`Project: ${ctx.project.name}`, ctx.project.instructions),
		section('Repositories', reposBody(ctx.project.repos)),
		section('Memory (global)', ctx.globalMemory),
		section(`Memory (project ${ctx.project.name})`, ctx.projectMemory),
		section('Tools', toolsBody(ctx.tools.map((t) => t.backendHint)))
	]);
}

export function assembleSessionConfig(ctx: PromptContext): LiveSessionConfig {
	const config: LiveSessionConfig = {
		model: ctx.settings.voiceModel,
		instructions: voicePrompt(ctx),
		delegation: {
			type: 'responses',
			responses: {
				model: ctx.settings.reasoningModel,
				instructions: backendPrompt(ctx),
				tools: ctx.tools.map((t) => t.definition),
				tool_choice: 'auto',
				parallel_tool_calls: false
			}
		}
	};
	// ❓ The voice field's name and place aren't confirmed for GPT-Live; only sent when set.
	const voice = ctx.settings.voice.trim();
	if (voice) config.voice = voice;
	return config;
}

function clip(text: string, limit: number): string {
	return text.length <= limit ? text : `${text.slice(0, limit - 1).trimEnd()}…`;
}
