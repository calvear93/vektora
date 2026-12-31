import { describe, expect, test } from 'vitest';
import { parseHttpFile } from '../../viewers/http/http.model.ts';
import {
	notesOf,
	orderHeaders,
	readRows,
	rowsOfRequest,
	rowsText,
	setNote,
	setRows,
} from './request-rows.model.ts';

const FILE = `### one
GET https://a.dev/x?page=1
Accept: application/json
# a comment of the person
X-Team: clinic

### two
POST https://a.dev/y
X-Other: 1

{}
`;
const entryOf = (text: string, index = 0) =>
	parseHttpFile(text).requests[index];

describe('rows of a request', () => {
	test('what a row is for is a comment, and nothing else changes', () => {
		const row = { kind: 'header', name: 'X-Other' } as const;
		const noted = setNote(FILE, 1, row, 'who asks: a team');

		expect(notesOf(noted, entryOf(noted, 1), 'header')).toStrictEqual(
			new Map([['X-Other', 'who asks: a team']]),
		);
		expect(entryOf(noted, 1).headers).toHaveLength(1);
		expect(entryOf(noted, 1).body).toBe('{}');
		expect(notesOf(noted, entryOf(noted), 'header').size).toBe(0);
		expect(setNote(noted, 1, row, '')).toBe(FILE);
		expect(notesOf(noted, entryOf(noted, 1), 'param').has('X-Other')).toBe(
			false,
		);
	});

	test('headers change places, and the comment between them stays', () => {
		const next = orderHeaders(FILE, 0, [1, 0]);

		expect(entryOf(next).headers.map(({ name }) => name)).toStrictEqual([
			'X-Team',
			'Accept',
		]);
		expect(next).toContain(
			'X-Team: clinic\n# a comment of the person\nAccept: application/json',
		);
	});

	test('rows go to a text and come back', () => {
		const rows = [
			{ isOff: false, name: 'a', value: 'x:y=z' },
			{ isOff: true, name: 'b', value: '' },
		];

		expect(readRows(rowsText(rows))).toStrictEqual(rows);
		expect(readRows('q=a:b\n\n//off: 1')).toStrictEqual([
			{ isOff: false, name: 'q', value: 'a:b' },
			{ isOff: true, name: 'off', value: '1' },
		]);
	});

	test('all the rows of a request are changed at once', () => {
		const headers = readRows('A: 1\n# B: 2\nC: 3');
		const more = setRows(FILE, 0, 'header', headers);

		expect(rowsOfRequest(entryOf(more), 'header')).toStrictEqual(headers);

		const none = setRows(more, 0, 'header', []);

		expect(entryOf(none).headers).toStrictEqual([]);
		expect(entryOf(none, 1)).toMatchObject({ body: '{}', name: 'two' });

		const params = setRows(FILE, 0, 'param', readRows('q=1\nr=2'));

		expect(entryOf(params).url).toBe('https://a.dev/x?q=1&r=2');
	});

	test('a file keeps how its lines end', () => {
		const text = FILE.replaceAll('\n', '\r\n');
		const next = setNote(text, 0, { kind: 'param', name: 'page' }, 'which');

		expect(next.replaceAll('\r\n', '')).not.toContain('\n');
	});
});
