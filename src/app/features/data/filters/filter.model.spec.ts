import { describe, expect, test } from 'vitest';
import { type DbStep, type ObjectRule } from '../../../ipc/ipc.model.ts';
import {
	type DbObject,
	isSeen,
	isSystem,
	isWrongRule,
	leftOutBy,
	newRule,
} from './filter.model.ts';

const rule = (
	isIncluded: boolean,
	of: ObjectRule['of'],
	by: ObjectRule['by'],
	text: string,
	isOn = true,
): ObjectRule => ({ by, isIncluded, isOn, of, text });
const object = (whole: string, kind: DbObject['kind'] = 'table'): DbObject => {
	const [schema = '', name = ''] = whole.split('.');

	return { kind, name, schema };
};
const ALL = [
	'sales.invoices',
	'sales.tmp_load',
	'sales.bkp_invoices_2024',
	'clients.people',
	'logs.events',
];
const left = (rules: readonly ObjectRule[]) =>
	ALL.filter((one) => leftOutBy(rules, object(one)) === undefined);

describe('the filters of objects', () => {
	test('leave in what is included, but for what is excluded', () => {
		expect(
			left([
				rule(true, 'schema', 'oneOf', 'Sales, clients'),
				rule(false, 'name', 'starts', 'TMP_'),
				rule(false, 'name', 'regex', String.raw`^bkp_.*_\d{4}$`),
			]),
		).toStrictEqual(['sales.invoices', 'clients.people']);
	});

	test('two of the same thing are one or the other; of two things, both', () => {
		expect(
			left([
				rule(true, 'name', 'contains', 'invoices'),
				rule(true, 'name', 'contains', 'people'),
			]),
		).toHaveLength(3);
		expect(
			left([
				rule(true, 'schema', 'oneOf', 'sales'),
				rule(true, 'name', 'contains', 'people'),
			]),
		).toStrictEqual([]);
	});

	test('say which rule takes something out', () => {
		const out = rule(false, 'name', 'starts', 'tmp_');

		expect(leftOutBy([out], object('sales.tmp_load'))).toBe(out);
		expect(
			leftOutBy([rule(true, 'name', 'ends', 's')], object('a.b')),
		).toBe('notIncluded');
	});

	test('a wildcard is of the whole text, and its signs are only signs', () => {
		const like = (text: string) =>
			left([rule(true, 'all', 'wildcard', text)]);

		expect(like('sales.*')).toHaveLength(3);
		expect(like('*.event?')).toStrictEqual(['logs.events']);
		expect(like('sales.inv')).toStrictEqual([]);
		// a dot is a dot, and a bracket breaks nothing
		expect(like('salesxinvoices')).toStrictEqual([]);
		expect(like('[(')).toStrictEqual([]);
	});

	test('a rule that is off, empty or cannot be read does not count', () => {
		expect(left([rule(true, 'name', 'contains', 'x', false)])).toHaveLength(
			5,
		);
		expect(left([newRule(true), newRule(false)])).toHaveLength(5);

		const wrong = rule(true, 'name', 'regex', '(');

		expect(isWrongRule(wrong)).toBe(true);
		expect(isWrongRule(newRule(true))).toBe(false);
		expect(left([wrong])).toHaveLength(5);
	});
});

describe('what is seen in the tree', () => {
	const steps = (...names: Array<[DbStep['kind'], string]>): DbStep[] =>
		names.map(([kind, name]) => ({ kind, name }));
	const seen = (rules: ObjectRule[], database = '') => ({
		connection: { database, engine: 'postgres' as const },
		filterAt: () => ({ id: 'f', name: 'F', rules }),
		hidesSystem: true,
	});

	test('what is of the server is hidden, unless it was asked for', () => {
		const catalog = steps(['schema', 'pg_catalog']);

		expect(isSeen(seen([]), catalog)).toBe(false);
		expect(isSeen(seen([], 'pg_catalog'), catalog)).toBe(true);
		expect(isSeen({ ...seen([]), hidesSystem: false }, catalog)).toBe(true);
		expect(
			isSystem('sqlserver', { kind: 'database', name: 'tempdb' }),
		).toBe(true);
		expect(isSystem('iris', { kind: 'schema', name: '%SYS' })).toBe(true);
		expect(isSystem('jdbc', { kind: 'schema', name: 'SYSIBM' })).toBe(true);
		expect(isSystem('jdbc', { kind: 'schema', name: 'SYSTEMS' })).toBe(
			false,
		);
		// a table with that name is the one of the person
		expect(isSystem('mysql', { kind: 'table', name: 'sys' })).toBe(false);
	});

	test('a schema goes by the rules of schemas, and a column with its table', () => {
		const some = seen([
			rule(false, 'schema', 'oneOf', 'logs'),
			rule(true, 'name', 'starts', 'inv'),
		]);

		expect(isSeen(some, steps(['schema', 'logs']))).toBe(false);
		expect(isSeen(some, steps(['schema', 'sales']))).toBe(true);
		expect(
			isSeen(some, steps(['schema', 'sales'], ['table', 'people'])),
		).toBe(false);
		expect(
			isSeen(
				some,
				steps(
					['schema', 'sales'],
					['table', 'invoices'],
					['column', 'id'],
				),
			),
		).toBe(true);
	});
});
