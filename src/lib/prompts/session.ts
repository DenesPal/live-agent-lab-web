// Builds the `session` object for POST /v1/live/sessions from settings (M1).
import type { LiveSessionConfig } from '#lib/live/index.ts';
import type { Settings } from '#lib/store/index.ts';
import { DEFAULT_VOICE_PROMPT, languageLine } from './voice';

export function buildSessionConfig(settings: Settings): LiveSessionConfig {
	const instructions = [
		DEFAULT_VOICE_PROMPT,
		languageLine(settings.conversationLanguage),
		settings.globalInstructions.trim() &&
			`User's standing instructions:\n${settings.globalInstructions.trim()}`
	]
		.filter(Boolean)
		.join('\n\n');
	const config: LiveSessionConfig = { model: settings.voiceModel, instructions };
	// ❓ The voice field's name and place aren't confirmed for GPT-Live; only sent when set.
	if (settings.voice.trim()) config.voice = settings.voice.trim();
	return config;
}
