import { describe, expect, it } from 'vitest';
import { clockAt, clockTime, isoAt, seconds, signedSeconds } from './time';

// A local time, whatever zone the tests run in.
const local = (h: number, m: number, s: number, ms = 0) =>
	new Date(2026, 11, 3, h, m, s, ms).getTime();

describe('clockTime', () => {
	it('is HH:MM:SS on the 24-hour local clock, zero-padded', () => {
		expect(clockTime(local(9, 5, 7))).toBe('09:05:07');
		expect(clockTime(local(0, 0, 0))).toBe('00:00:00');
		expect(clockTime(local(23, 59, 59, 999))).toBe('23:59:59');
		expect(clockTime(local(14, 3, 22))).toBe('14:03:22');
	});

	it('adds the offset since the conversation started', () => {
		const started = local(14, 3, 20);
		expect(clockAt(started, 0)).toBe('14:03:20');
		expect(clockAt(started, 2_400)).toBe('14:03:22');
		expect(clockAt(started, 61_000)).toBe('14:04:21');
		expect(isoAt(started, 2_000)).toBe(new Date(started + 2_000).toISOString());
	});
});

describe('seconds', () => {
	it('has one decimal and a unit', () => {
		expect(seconds(0)).toBe('0.0 s');
		expect(seconds(1_234)).toBe('1.2 s');
		expect(seconds(12_450)).toBe('12.5 s');
		expect(seconds(60_000)).toBe('60.0 s');
	});

	it('never shows a negative or broken duration', () => {
		expect(seconds(-500)).toBe('0.0 s');
		expect(seconds(Number.NaN)).toBe('0.0 s');
	});
});

describe('signedSeconds', () => {
	it('signs a moment relative to the start', () => {
		expect(signedSeconds(1_200)).toBe('+1.2 s');
		expect(signedSeconds(-400)).toBe('−0.4 s');
		expect(signedSeconds(0)).toBe('0.0 s');
	});

	it('shows a hair of difference as zero, not −0.0', () => {
		expect(signedSeconds(-40)).toBe('0.0 s');
		expect(signedSeconds(40)).toBe('0.0 s');
	});
});
