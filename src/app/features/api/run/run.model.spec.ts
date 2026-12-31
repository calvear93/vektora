import { describe, expect, test } from 'vitest';
import {
	type CollectionReport,
	type CollectionResult,
} from '../../../ipc/ipc.model.ts';
import {
	mergeReports,
	movePlanned,
	planOf,
	type PlannedRequest,
	resultRows,
	roundOf,
	runFile,
} from './run.model.ts';

const FILES = [
	runFile(
		'a.http',
		'/p/a.http',
		'### one\nGET https://a.dev\n\n### two\nGET https://a.dev/2\n',
	),
	runFile('b.http', '/p/b.http', '### feed\nWEBSOCKET wss://a.dev\n'),
];
const names = (plan: ReturnType<typeof planOf>) =>
	plan.map(({ entry }) => entry.name);
const result = (
	index: number,
	outcome: CollectionResult['outcome'],
	more: Partial<CollectionResult> = {},
): CollectionResult => ({
	depends: [],
	elapsedMs: 1,
	error: null,
	file: 'a.http',
	index,
	iteration: 1,
	method: 'GET',
	name: `r${index}`,
	outcome,
	row: 0,
	size: 0,
	status: 200,
	tests: [],
	url: '',
	...more,
});
const report = (results: CollectionResult[]): CollectionReport => ({
	elapsedMs: 10,
	end: 'done',
	environment: '',
	failed: results.filter(({ outcome }) => outcome === 'failed').length,
	name: 'x',
	passed: results.filter(({ outcome }) => outcome === 'passed').length,
	results,
	skipped: 0,
	startedAt: '',
	testsFailed: 0,
	testsPassed: 0,
	total: results.length,
	version: 1,
});

describe('run of a collection', () => {
	test('every request is planned, and what stays connected is left out', () => {
		const plan = planOf(FILES);

		expect(names(plan)).toStrictEqual(['one', 'two', 'feed']);
		expect(plan.map(({ isOn }) => isOn)).toStrictEqual([true, true, false]);
	});

	test('the order and the choice stay when the files are read again', () => {
		const plan = movePlanned(planOf(FILES), 'a.http#two#0', 0).map((one) =>
			one.entry.name === 'one' ? { ...one, isOn: false } : one,
		);
		const grown = [
			runFile(
				'a.http',
				'/p/a.http',
				`### new\nGET https://a.dev/0\n\n${FILES[0].text}`,
			),
			FILES[1],
		];
		const next = planOf(grown, plan);

		expect(names(next)).toStrictEqual(['two', 'one', 'feed', 'new']);
		expect(next.map(({ index }) => index)).toStrictEqual([2, 1, 0, 0]);
		expect(next.map(({ isOn }) => isOn)).toStrictEqual([
			true,
			false,
			false,
			true,
		]);
	});

	test('each time has its heading, only when there is more than one', () => {
		const once = [result(0, 'passed'), result(1, 'failed')];
		const twice = [
			...once,
			result(0, 'passed', { iteration: 2 }),
			result(1, 'passed', { iteration: 2 }),
		];

		expect(resultRows(once).map(({ kind }) => kind)).toStrictEqual([
			'result',
			'result',
		]);
		expect(resultRows(twice).map(({ kind }) => kind)).toStrictEqual([
			'pass',
			'result',
			'result',
			'pass',
			'result',
			'result',
		]);
		expect(resultRows(twice, true)).toMatchObject([
			{ failed: 1, kind: 'pass' },
			{ kind: 'result', position: 1 },
		]);
	});

	test('in a round each goes as many times as it weighs, spread out', () => {
		const one = (id: string, weight?: number, isOn = true) =>
			({ id, isOn, weight }) as PlannedRequest;

		expect(
			roundOf([
				one('a', 3),
				one('b'),
				one('c', 2),
				one('d', 5, false),
			]).map(({ id }) => id),
		).toStrictEqual(['a', 'b', 'c', 'a', 'c', 'a']);
		expect(roundOf([])).toStrictEqual([]);
	});

	test('what goes again takes the place of what failed', () => {
		const before = report([result(0, 'passed'), result(1, 'failed')]);
		const after = mergeReports(before, report([result(1, 'passed')]));

		expect(after).toMatchObject({ failed: 0, passed: 2, total: 2 });
		expect(after.results.map(({ index }) => index)).toStrictEqual([0, 1]);
	});
});
