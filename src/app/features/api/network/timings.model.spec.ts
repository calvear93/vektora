import { expect, test } from 'vitest';
import {
	headersBytes,
	slowestOf,
	spreadOf,
	stagesOf,
	stagesOfAnswer,
} from './timings.model.ts';

test('the stages are told one after the other, and only the ones there were', () => {
	expect(
		stagesOf({ connectMs: 2, downloadMs: 0, sendMs: 0.5, waitMs: 10 }),
	).toStrictEqual([
		{ ms: 2, stage: 'connect', startMs: 0 },
		{ ms: 0.5, stage: 'send', startMs: 2 },
		{ ms: 10, stage: 'wait', startMs: 2.5 },
		{ ms: 0, stage: 'download', startMs: 12.5 },
	]);
	expect(stagesOf(undefined)).toStrictEqual([]);
});

test('an answer with nothing measured by stage tells its wait and its download', () => {
	expect(stagesOfAnswer({ elapsedMs: 40, firstByteMs: 30 })).toStrictEqual([
		{ ms: 30, stage: 'wait', startMs: 0 },
		{ ms: 10, stage: 'download', startMs: 30 },
	]);
	expect(
		stagesOfAnswer({
			elapsedMs: 40,
			firstByteMs: 30,
			timings: { waitMs: 5 },
		}),
	).toStrictEqual([{ ms: 5, stage: 'wait', startMs: 0 }]);
});

test('the stage most of the time went in is told with its share', () => {
	expect(slowestOf(stagesOf({ connectMs: 10, waitMs: 30 }))).toStrictEqual({
		share: 0.75,
		stage: 'wait',
	});
	expect(slowestOf(stagesOf({ waitMs: 0 }))).toBeNull();
	expect(slowestOf([])).toBeNull();
});

test('the headers are counted in bytes, as they came', () => {
	expect(headersBytes([['a', 'b']])).toBe(6);
	expect(headersBytes([['x', 'ñ']])).toBe(7);
	expect(headersBytes([])).toBe(0);
});

test('the times of some answers are spread from the least to the most', () => {
	expect(spreadOf([30, 10, 20])).toStrictEqual({
		maxMs: 30,
		medianMs: 20,
		minMs: 10,
	});
	expect(spreadOf([10, 40])?.medianMs).toBe(25);
	expect(spreadOf([10])).toBeNull();
});
