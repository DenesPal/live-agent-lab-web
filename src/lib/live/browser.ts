// Real browser implementations of SessionDeps.
import type { Logger, SessionDeps } from './types';

export function devLogger(prefix = '[live]'): Logger {
	const enabled = import.meta.env.DEV;
	return {
		debug: (m) => {
			if (enabled) console.debug(prefix, m);
		},
		warn: (m) => {
			if (enabled) console.warn(prefix, m);
		}
	};
}

export function browserDeps(logger: Logger = devLogger()): SessionDeps {
	let audio: HTMLAudioElement | undefined;
	let seq = 0;
	return {
		getUserMedia: (c) => navigator.mediaDevices.getUserMedia(c),
		createPeerConnection: () => new RTCPeerConnection(),
		fetch: (input, init) => fetch(input, init),
		playRemoteAudio(stream) {
			audio ??= new Audio();
			audio.autoplay = true;
			audio.srcObject = stream;
		},
		stopRemoteAudio() {
			if (audio) {
				audio.pause();
				audio.srcObject = null;
			}
		},
		newId: () =>
			typeof crypto !== 'undefined' && 'randomUUID' in crypto
				? `evt_${crypto.randomUUID()}`
				: `evt_${Date.now()}_${++seq}`,
		setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
		clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>),
		logger
	};
}
