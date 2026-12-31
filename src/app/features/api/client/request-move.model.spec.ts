import { describe, expect, test } from 'vitest';
import { requestText } from '../../viewers/http/http-edit.model.ts';
import { parseHttpFile } from '../../viewers/http/http.model.ts';
import { insertRequest, moveRequest } from './request-move.model.ts';

const FILE = `@host = https://a.dev

GET {{host}}/first
Accept: */*

### two
# @name two
POST {{host}}/two

{"a": 1}

### three
GET {{host}}/three
`;
const urls = (text: string) =>
	parseHttpFile(text).requests.map(({ url }) => url.replace('{{host}}/', ''));

describe('requests that change places', () => {
	test('one goes before another, or to the end', () => {
		expect(urls(moveRequest(FILE, 2, 0))).toStrictEqual([
			'three',
			'first',
			'two',
		]);
		expect(urls(moveRequest(FILE, 0, 3))).toStrictEqual([
			'two',
			'three',
			'first',
		]);
		expect(urls(moveRequest(FILE, 0, 2))).toStrictEqual([
			'two',
			'first',
			'three',
		]);
		expect(moveRequest(FILE, 1, 2)).toBe(FILE);
		expect(moveRequest(FILE, 1, 1)).toBe(FILE);
	});

	test('nothing of a request, nor the variables of the file, is lost', () => {
		for (const [from, to] of [
			[0, 3],
			[1, 0],
			[2, 0],
			[2, 1],
		]) {
			const file = parseHttpFile(moveRequest(FILE, from, to));
			const two = file.requests.find(({ title }) => title === 'two');

			expect(file.variables).toStrictEqual({ host: 'https://a.dev' });
			expect(file.requests).toHaveLength(3);
			expect(two).toMatchObject({ body: '{"a": 1}', id: 'two' });
		}
	});

	test('one goes to another file, with its lines as that file has them', () => {
		const other = '### x\r\nGET https://b.dev\r\n';
		const next = insertRequest(other, requestText(FILE, 1), 0);

		expect(parseHttpFile(next).requests.map(({ name }) => name)).toEqual([
			'two',
			'x',
		]);
		expect(next.replaceAll('\r\n', '')).not.toContain('\n');
	});
});
