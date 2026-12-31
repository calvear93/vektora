import { describe, expect, test } from 'vitest';
import { newConnection } from '../engines.ts';
import {
	applyPreset,
	draftColumns,
	type ExportAsk,
	estimateOf,
	fileFor,
	namesProblem,
	newDraft,
	presetOf,
	secondsLeft,
	specOf,
	totalOf,
	withEnding,
} from './export.model.ts';

const PLAN = {
	columns: ['id', 'name', 'city'].map((name) => ({
		name,
		nullable: false,
		primaryKey: name === 'id',
		type: 'text',
	})),
	engine: 'postgres',
	hasStretches: true,
	keys: ['id'],
	strategy: 'key',
} as const;
const CONFIG = {
	atOnce: 2,
	folder: '',
	format: 'csv',
	pageRows: 0,
	pageSeconds: 120,
	presets: [],
	retries: 5,
	strategy: 'auto',
} as const;
const ASK: ExportAsk = {
	connection: { ...newConnection('postgres'), id: 'a' },
	estimate: 900,
	name: 'sales',
	source: { condition: '', path: [], type: 'table' },
};
const plan = { ...PLAN, columns: [...PLAN.columns], keys: ['id'] };
const config = { ...CONFIG, presets: [] };
const draft = () => newDraft(config, plan, ASK, 'D:\\Out');

describe('the file', () => {
	test.each([
		['D:\\Out\\', 'sales', 'D:\\Out\\sales.csv'],
		['/home/ana', 'a/b:c', '/home/ana/a_b_c.csv'],
		['D:\\Out', '   ', 'D:\\Out\\export.csv'],
	])('goes in %s as the name of %s', (folder, name, file) => {
		expect(fileFor(folder, name, { format: 'csv', isPacked: false })).toBe(
			file,
		);
	});

	test.each([
		['C:\\a.b\\x.csv', 'json', false, 'C:\\a.b\\x.json'],
		['C:\\x.csv.gz', 'tsv', false, 'C:\\x.tsv'],
		['C:\\x.json', 'jsonLines', true, 'C:\\x.jsonl.gz'],
		// one of the person stays
		['C:\\x.txt', 'csv', false, 'C:\\x.txt'],
		['C:\\a.b\\x', 'csv', false, 'C:\\a.b\\x.csv'],
	] as const)('%s, as %s, is %4$s', (file, format, isPacked, own) => {
		expect(withEnding(file, { format, isPacked })).toBe(own);
	});
});

describe('what the core is told', () => {
	test('says nothing of the columns when they go as they come', () => {
		expect(specOf(draft(), ASK, plan)).toMatchObject({
			columns: [],
			estimate: 900,
			file: 'D:\\Out\\sales.csv',
			keys: ['id'],
			strategy: 'key',
		});
	});

	test('says them in their order once something of them changes', () => {
		const { columns, ...rest } = draft();
		const [id, name, city] = columns;

		expect(
			specOf(
				{ ...rest, columns: [name!, id!, city!] },
				ASK,
				plan,
			).columns.map(({ from }) => from),
		).toEqual(['name', 'id', 'city']);
		expect(
			specOf(
				{
					...rest,
					columns: [
						id!,
						{ ...name!, name: ' ' },
						{ ...city!, isOn: false },
					],
				},
				ASK,
				plan,
			).columns,
		).toEqual([
			{ fixed: '', format: 'auto', from: 'id', name: 'id' },
			{ fixed: '', format: 'auto', from: 'name', name: 'name' },
		]);
	});

	test('takes no key to what is read in one go, nor how many rows some of them are', () => {
		expect(
			specOf(
				{ ...draft(), strategy: 'stream' },
				{
					...ASK,
					source: { condition: 'id > 3', path: [], type: 'table' },
				},
				plan,
			),
		).toMatchObject({ estimate: null, keys: [], strategy: 'stream' });
	});

	test('reads in stretches all of it, to one file, by the key of the table', () => {
		const one = draft();

		expect(
			specOf(
				{
					...one,
					keys: ['name'],
					mostRows: 10,
					strategy: 'range',
					writing: { ...one.writing, partRows: 5 },
				},
				ASK,
				plan,
			),
		).toMatchObject({
			keys: ['id'],
			mostRows: 0,
			readers: 4,
			strategy: 'range',
			writing: { partRows: 0 },
		});
	});

	test('does not begin by a key the table has not', () => {
		expect(
			newDraft(
				{ ...config, strategy: 'key' },
				{ ...plan, keys: [] },
				ASK,
				'D:\\',
			).strategy,
		).toBe('auto');
	});
});

describe('the names in the file', () => {
	const named = (...names: string[]) =>
		draftColumns(names.map((name) => ({ name, type: '' })));

	test('are each its own', () => {
		expect(namesProblem(named('a', 'b'), 'csv')).toBeUndefined();
		expect(namesProblem(named('a', 'a'), 'csv')).toBe('twice');
		expect(namesProblem([], 'csv')).toBe('none');
	});

	test('are not a value and an object at once', () => {
		expect(namesProblem(named('a', 'a.b'), 'json')).toBe('twice');
		expect(namesProblem(named('a', 'a.b'), 'csv')).toBeUndefined();
		expect(namesProblem(named('a.c', 'a.b'), 'json')).toBeUndefined();
	});
});

test('a mapping is used again in a table that is not the same', () => {
	const first = draft();
	const [id, name, city] = first.columns;
	const preset = presetOf(
		{
			...first,
			columns: [
				{ ...city!, name: 'address.city' },
				{
					...id!,
					id: 'fixed:0',
					fixed: 'SAP',
					from: null,
					name: 'origin',
				},
				{ ...name!, isOn: false },
			],
		},
		'mine',
	);
	const others = draftColumns(
		['id', 'city', 'zip'].map((own) => ({ name: own, type: 'text' })),
	);

	expect(
		applyPreset(others, preset).map(({ isOn, name: own }) => [own, isOn]),
	).toEqual([
		['address.city', true],
		['origin', true],
		['id', false],
		['zip', false],
	]);
});

describe('how much is left', () => {
	const spec = specOf(draft(), ASK, plan);

	test('is told with what is known', () => {
		expect(secondsLeft({ rows: 300, spec, speed: 100 })).toBe(6);
		expect(totalOf({ rows: 1, spec: { ...spec, mostRows: 50 } })).toBe(50);
	});

	test('is not made up', () => {
		expect(totalOf({ rows: 901, spec })).toBeUndefined();
		expect(secondsLeft({ rows: 1, spec, speed: 0 })).toBeUndefined();
		expect(
			totalOf({ rows: 1, spec: { ...spec, estimate: null } }),
		).toBeUndefined();
	});

	test.each([
		['~3.200', 3200],
		['', undefined],
		['a table', undefined],
	])('%s are %s rows', (detail, rows) => {
		expect(estimateOf(detail)).toBe(rows);
	});
});
