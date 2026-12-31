import { describe, expect, test } from 'vitest';
import {
	countText,
	cpuShare,
	memoryFigure,
	durationParts,
	nextTask,
} from './status.model.ts';

describe('countText', () => {
	test('counts words, lines and characters', () => {
		expect(countText('one two\n three  four\n')).toStrictEqual({
			characters: 21,
			lines: 3,
			words: 4,
		});
	});

	test('an empty text has nothing', () => {
		expect(countText('')).toStrictEqual({
			characters: 0,
			lines: 0,
			words: 0,
		});
		expect(countText('  \n ').words).toBe(0);
	});
});

describe('memoryFigure', () => {
	// tests
	test('is told in megabytes, and in gigabytes once there are many', () => {
		const mega = 1024 ** 2;

		expect(memoryFigure(732 * mega)).toStrictEqual({
			unit: 'MB',
			value: 732,
		});
		expect(memoryFigure(1879 * mega)).toStrictEqual({
			unit: 'GB',
			value: 1.8,
		});
	});
});

describe('cpuShare', () => {
	test('is the share of one processor taken between two measures', () => {
		expect(cpuShare({ cpuMs: 1000 }, { cpuMs: 1500 }, 1000, 1)).toBe(50);
		expect(cpuShare({ cpuMs: 0 }, { cpuMs: 4000 }, 2000, 8)).toBe(25);
	});

	test('one measure alone says nothing', () => {
		expect(cpuShare(undefined, { cpuMs: 10 }, 1000, 1)).toBeUndefined();
	});

	test('a process that ended does not make it negative', () => {
		expect(cpuShare({ cpuMs: 900 }, { cpuMs: 100 }, 1000, 1)).toBe(0);
	});
});

describe('nextTask', () => {
	const now = Date.parse('2026-01-01T10:00:00Z');
	const task = (id: string, next: string | null, running = false) => ({
		id,
		next,
		problem: null,
		running,
	});

	test('it is the one that is due first, or the one that runs', () => {
		const later = task('later', '2026-01-01T12:00:00Z');
		const soon = task('soon', '2026-01-01T10:20:00Z');
		const past = task('past', '2026-01-01T09:00:00Z');

		expect(nextTask([later, past, soon], now)?.id).toBe('soon');
		expect(nextTask([soon, task('now', null, true)], now)).toMatchObject({
			id: 'now',
			isRunning: true,
		});
		expect(nextTask([past, task('off', null)], now)).toBeUndefined();
	});
});

describe('durationParts', () => {
	test.each([
		[240, [0.2]],
		[3240, [3.2]],
		[42_400, [42]],
		[83_000, [1, 23]],
		[3_720_000, [1, 2]],
	])('%s ms are said as %s', (elapsed, values) => {
		expect(durationParts(elapsed).map(({ value }) => value)).toStrictEqual(
			values,
		);
	});
});
