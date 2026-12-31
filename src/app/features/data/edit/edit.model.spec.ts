import { describe, expect, test } from 'vitest';
import { type DbCell, type DbColumn } from '../../../ipc/ipc.model.ts';
import { type Source } from '../query/source.model.ts';
import { newRun, type Run } from '../run.model.ts';
import {
	canEditCell,
	changesOf,
	copyOfRow,
	countEdits,
	type Editable,
	editableOf,
	NO_EDITS,
	readCell,
	revertRow,
	type RowEdits,
	setCell,
	toggleRemoved,
	withEdits,
} from './edit.model.ts';

const COLUMNS: DbColumn[] = [
	{ kind: 'number', name: 'id', type: 'integer' },
	{ kind: 'text', name: 'Name', type: 'text' },
	{ kind: 'binary', name: 'photo', type: 'bytea' },
	{ kind: 'number', name: 'twice', type: '' },
];
const SOURCE: Source = {
	columns: [
		{ isKey: true, name: 'id' },
		{ isKey: false, name: 'name' },
		{ isKey: false, name: 'photo' },
		undefined,
	],
	name: 'people',
	table: {
		keys: ['id'],
		path: [
			{ kind: 'schema', name: 'public' },
			{ kind: 'table', name: 'people' },
		],
	},
};
const PHOTO = { hex: '00', size: 1 };
const ROWS: DbCell[][] = [
	[1, 'Ana', PHOTO, 2],
	[2, null, null, 4],
	[3, 'Eva', { size: 9, text: 'x' }, 6],
];
const RESULT = { columns: COLUMNS, rows: ROWS };
const postgres = { driver: '', engine: 'postgres', readOnly: false } as const;
const ran = (statements = 1, results = 1): Run => ({
	...newRun(1),
	isRunning: false,
	results: Array.from({ length: results }, (_, index) => ({
		...RESULT,
		id: String(index),
		isWhole: true,
		statement: 0,
	})),
	statements: Array.from({ length: statements }, () => ({
		line: 1,
		notices: [],
		risk: 'read' as const,
		status: 'done' as const,
		text: 'select 1',
	})),
});
const EDITABLE = editableOf(postgres, ran(), SOURCE) as Editable;

describe('which rows can be changed', () => {
	// tests
	test('the ones of one table, with its whole key on show', () => {
		expect(EDITABLE.path).toEqual(SOURCE.table!.path);
	});

	test.each([
		['readOnly', { ...postgres, readOnly: true }, ran(), SOURCE],
		['engine', { ...postgres, engine: 'odbc' }, ran(), SOURCE],
		['engine', { ...postgres, engine: 'mongodb' }, ran(), SOURCE],
		['irisWeb', { ...postgres, engine: 'iris' }, ran(), SOURCE],
		['many', postgres, ran(2), SOURCE],
		['many', postgres, ran(1, 2), SOURCE],
		['table', postgres, ran(), undefined],
		['table', postgres, ran(), { columns: [], name: 'people' }],
		// a view has no key
		[
			'key',
			postgres,
			ran(),
			{ ...SOURCE, table: { ...SOURCE.table!, keys: [] } },
		],
		// a part of the key is of many rows
		[
			'key',
			postgres,
			ran(),
			{ ...SOURCE, table: { ...SOURCE.table!, keys: ['id', 'other'] } },
		],
		[
			'key',
			postgres,
			ran(),
			{ ...SOURCE, columns: [SOURCE.columns[0], SOURCE.columns[0]] },
		],
	] as const)('not otherwise: %s', (why, connection, run, source) => {
		expect(editableOf(connection, run, source as Source)).toBe(why);
	});

	test('IRIS goes by its driver', () => {
		expect(
			editableOf(
				{ driver: 'jdbc', engine: 'iris', readOnly: false },
				ran(),
				SOURCE,
			),
		).toBeTypeOf('object');
	});

	test('a cell that is not whole, is binary or is worked out is not', () => {
		const can = (row: number, column: number) =>
			canEditCell(EDITABLE, COLUMNS[column]!, column, ROWS[row]![column]);

		expect([can(0, 0), can(1, 1), can(0, 2), can(1, 2), can(0, 3)]).toEqual(
			[true, true, false, false, false],
		);
		expect(canEditCell(EDITABLE, COLUMNS[1]!, 1, { size: 9, text: 'x' })).toBe(
			false,
		);
	});
});

describe('what is changed', () => {
	// tests
	test('the value it had is not a change', () => {
		const changed = setCell(NO_EDITS, ROWS, { column: 1, row: 0 }, 'Bea');

		expect(countEdits(changed)).toBe(1);
		expect(withEdits(ROWS, changed, 4)[0]).toEqual([1, 'Bea', PHOTO, 2]);
		expect(setCell(changed, ROWS, { column: 1, row: 0 }, 'Ana')).toEqual(
			NO_EDITS,
		);
		// nothing and an empty text are not the same
		expect(
			countEdits(setCell(NO_EDITS, ROWS, { column: 1, row: 1 }, '')),
		).toBe(1);
	});

	test('rows come and go', () => {
		const added: RowEdits = { ...NO_EDITS, added: [{ 1: 'New' }, {}] };
		const written = setCell(added, ROWS, { column: 0, row: 4 }, 9);

		expect(withEdits(ROWS, written, 4).slice(3)).toEqual([
			[undefined, 'New', undefined, undefined],
			[9, undefined, undefined, undefined],
		]);
		// a new one is only let go; one that was there is marked
		expect(toggleRemoved(written, 3, 3).added).toEqual([{ 0: 9 }]);
		expect(toggleRemoved(written, 3, 1).removed).toEqual([1]);
		expect(toggleRemoved(toggleRemoved(written, 3, 1), 3, 1)).toEqual(
			written,
		);

		const both = toggleRemoved(
			setCell(NO_EDITS, ROWS, { column: 1, row: 0 }, 'Bea'),
			3,
			0,
		);

		expect(countEdits(both)).toBe(1);
		expect(revertRow(both, 3, 0)).toEqual(NO_EDITS);
	});

	test('a copy has no key, and is of what is whole', () => {
		expect(copyOfRow(EDITABLE, ROWS[1]!)).toEqual({ 1: null, 2: null });
		expect(copyOfRow(EDITABLE, ROWS[0]!)).toBeUndefined();
	});

	test('the core is told the key and what was seen', () => {
		let edits = setCell(NO_EDITS, ROWS, { column: 0, row: 0 }, 7);

		edits = setCell(edits, ROWS, { column: 1, row: 0 }, 'Bea');
		edits = setCell(edits, ROWS, { column: 1, row: 1 }, 'lost');
		edits = toggleRemoved(edits, 3, 1);
		edits = toggleRemoved(edits, 3, 2);
		edits = { ...edits, added: [{ 1: 'New' }] };

		const id = (value: number) => ({ column: 'id', kind: 'number', value });
		// by its name in the table, and not in the result
		const name = (value: DbCell) => ({ column: 'name', kind: 'text', value });

		expect(changesOf(EDITABLE, RESULT, edits)).toEqual({
			changes: [
				{
					before: [
						id(2),
						name(null),
						{ column: 'photo', kind: 'binary', value: null },
					],
					key: [id(2)],
					type: 'delete',
				},
				// what is cut is not compared
				{ before: [id(3), name('Eva')], key: [id(3)], type: 'delete' },
				{
					after: [id(7), name('Bea')],
					before: [id(1), name('Ana')],
					key: [id(1)],
					type: 'update',
				},
				{ type: 'insert', values: [name('New')] },
			],
			places: [1, 2, 0, 3],
		});
	});
});

test.each([
	['12', 'number', 12],
	[' -3 ', 'number', -3],
	['10.50', 'number', '10.50'],
	['9007199254740993', 'number', '9007199254740993'],
	['007', 'number', '007'],
	['1e5', 'number', '1e5'],
	['', 'number', null],
	['10,5', 'number', undefined],
	['1 or 1=1', 'number', undefined],
	['Sí', 'bool', true],
	['0', 'bool', false],
	['maybe', 'bool', undefined],
	['', 'text', ''],
	[' a ', 'text', ' a '],
	['', 'date', null],
	['2026-12-31', 'date', '2026-12-31'],
] as const)('%j in a column of %s', (text, kind, value) => {
	expect(readCell(text, kind)).toBe(value);
});
