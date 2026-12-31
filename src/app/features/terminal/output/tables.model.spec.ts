import { describe, expect, test } from 'vitest';
import { readableOf } from './tables.model.ts';

const csv = (text: string) => {
	const found = readableOf(text);

	return found?.extension === 'csv' ? found.text.split('\n') : found;
};

describe('readableOf', () => {
	test('a list of a JSON is a table, with the names of all', () => {
		expect(
			csv('npm warn old\n[{"a":1,"b":{"c":2}},{"a":null,"d":"x,y"}]'),
		).toEqual(['a,b,d', '1,"{""c"":2}",', ',,"x,y"']);
	});

	test('one for each line is a table too', () => {
		expect(csv('{"a":1}\n{"a":2}')).toEqual(['a', '1', '2']);
	});

	test('any other JSON stays one, with its long numbers as they were', () => {
		expect(readableOf('{"a":[1]}')).toEqual({
			extension: 'json',
			text: '{\n  "a": [\n    1\n  ]\n}',
		});

		const long = '{\n "id": 12345678901234567890\n}';

		expect(readableOf(long)?.text).toBe(long);
	});

	test('the tables of a database', () => {
		expect(
			csv(
				' id | name \n----+------\n  1 | Ana\n  2 | \n    | Eva\n(3 rows)',
			),
		).toEqual(['id,name', '1,Ana', '2,', ',Eva']);
		expect(
			csv(
				'+----+------+\n| id | name |\n+----+------+\n| 1  | Ana  |\n+----+------+\n1 row in set',
			),
		).toEqual(['id,name', '1,Ana']);
	});

	test('one in a box, and one of Markdown', () => {
		expect(
			csv('┌───┬───┐\n│ a │ b │\n├───┼───┤\n│ 1 │   │\n└───┴───┘'),
		).toEqual(['a,b', '1,']);
		expect(
			csv(String.raw`| a | b |
|---|:-:|
| 1 \| 2 | 3 |`),
		).toEqual(['a,b', '1 | 2,3']);
	});

	test('one of PowerShell, with its numbers to the right', () => {
		expect(
			csv(
				[
					'',
					'Handles  Name         Id',
					'-------  ----         --',
					'    512  Code      12345',
					'     98  my app        7',
					'',
				].join('\n'),
			),
		).toEqual(['Handles,Name,Id', '512,Code,12345', '98,my app,7']);
	});

	test('one of docker', () => {
		expect(
			csv(
				[
					'CONTAINER ID   IMAGE      STATUS          PORTS     NAMES',
					'cb533808d5a7   postgres   Up 2 minutes              pg',
				].join('\n'),
			),
		).toEqual([
			'CONTAINER ID,IMAGE,STATUS,PORTS,NAMES',
			'cb533808d5a7,postgres,Up 2 minutes,,pg',
		]);
	});

	test.each([
		'Done in 2 s',
		'a | b\nc | d',
		'[INFO] ready\n[INFO] done]',
		'[]',
		'one\n---\ntwo',
		'PID   NAME\nlongerthanthat 1',
		'NAME ONLY',
		'',
	])('nothing sure, nothing told: %j', (text) => {
		expect(readableOf(text)).toBeUndefined();
	});
});
