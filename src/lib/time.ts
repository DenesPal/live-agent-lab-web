// How times and durations are shown (#157): wall-clock times on the local clock as `HH:MM:SS`,
// durations in seconds with one decimal. The store keeps milliseconds since the conversation
// started, so a time on screen is the conversation's start plus that offset.

const pad = (n: number) => String(n).padStart(2, '0');

/** `HH:MM:SS` on the local clock (24 hours), for an absolute time in milliseconds. */
export function clockTime(epochMs: number): string {
	const d = new Date(epochMs);
	return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** The same for a moment `ms` after the conversation started at `startedAt`. */
export function clockAt(startedAt: number, ms: number): string {
	return clockTime(startedAt + ms);
}

/** A duration in seconds with one decimal: `3.2 s`. Never negative; bad input reads as zero. */
export function seconds(ms: number): string {
	// Rounded in tenths first: `toFixed` rounds 12.45 down.
	const tenths = Number.isFinite(ms) && ms > 0 ? Math.round(ms / 100) : 0;
	return `${(tenths / 10).toFixed(1)} s`;
}

/**
 * A moment relative to another, with its sign: `+1.2 s`, `−0.4 s` (a true minus), `0.0 s`. Judged
 * after rounding, so a hair of difference doesn't show as `−0.0 s`.
 */
export function signedSeconds(ms: number): string {
	const tenths = Math.round(ms / 100);
	if (!Number.isFinite(tenths) || tenths === 0) return '0.0 s';
	return `${tenths < 0 ? '−' : '+'}${seconds(Math.abs(tenths) * 100)}`;
}

/** An ISO timestamp for the `datetime` attribute of a `<time>` element. */
export function isoAt(startedAt: number, ms: number): string {
	return new Date(startedAt + ms).toISOString();
}
