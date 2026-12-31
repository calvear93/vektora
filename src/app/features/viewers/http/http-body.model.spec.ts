import { describe, expect, test } from 'vitest';
import {
	authOf,
	type BodyMode,
	bodyModeOf,
	formatJson,
	readForm,
	readGraphql,
	readMultipart,
	setAuth,
	setBodyMode,
	writeForm,
	writeMultipart,
} from './http-body.model.ts';
import { headerOf, parseHttpFile } from './http.model.ts';

const entryOf = (text: string) => parseHttpFile(text).requests[0]!;

describe('the body of a request', () => {
	test('is of the kind its header says, or of the one it looks like', () => {
		const modeOf = (rest: string) =>
			bodyModeOf(entryOf(`POST http://x\n${rest}`));

		expect(modeOf('')).toBe('none');
		expect(modeOf('\n{"a": 1}')).toBe('json');
		expect(modeOf('\n< ./photo.png')).toBe('file');
		expect(modeOf('\n<a>\n</a>')).toBe('xml');
		expect(modeOf('\n{"query":"{ a }"}')).toBe('graphql');
		expect(modeOf('\n{"query":"q","page":1}')).toBe('json');
		expect(
			modeOf('Content-Type: application/x-www-form-urlencoded\n\na=1'),
		).toBe('form');
		expect(modeOf('Content-Type: text/plain\n\nx')).toBe('text');
	});

	test('becomes of another kind, and says so in its header', () => {
		let text = 'POST http://x\nA: b\n';
		const change = (mode: BodyMode) => {
			text = setBodyMode(text, 0, mode);

			return entryOf(text);
		};

		for (const mode of [
			'json',
			'form',
			'multipart',
			'graphql',
			'xml',
			'text',
			'file',
			'none',
		] as const)
			expect(bodyModeOf(change(mode))).toBe(mode);

		expect(headerOf(entryOf(text), 'content-type')).toBeUndefined();
		expect(headerOf(entryOf(text), 'a')).toBe('b');
	});

	test('a form keeps its fields and the names in them', () => {
		const fields = [
			{ name: 'grant type', value: 'a&b=c' },
			{ name: 'secret', value: '{{secret:CLIENT ID}} ñ' },
		];

		expect(writeForm(fields)).toBe(
			'grant+type=a%26b%3Dc&secret={{secret:CLIENT ID}}+%C3%B1',
		);
		expect(readForm(writeForm(fields))).toEqual(fields);
		expect(readForm('a=1&\n  b=2')).toEqual([
			{ name: 'a', value: '1' },
			{ name: 'b', value: '2' },
		]);
	});

	test('a form with files names each one', () => {
		const fields = [
			{ isFile: false, name: 'note', value: 'two\nlines' },
			{ isFile: true, name: 'photo', value: './in/a.png' },
		];
		const body = writeMultipart(fields);

		expect(body).toContain(
			'name="photo"; filename="a.png"\n\n< ./in/a.png',
		);
		expect(readMultipart(body)).toEqual(fields);
		expect(readMultipart('not one')).toEqual([]);
	});

	test('GraphQL reads its query and its variables', () => {
		expect(readGraphql('{"query":"{ a }","variables":{"b":1}}')).toEqual({
			query: '{ a }',
			variables: '{\n  "b": 1\n}',
		});
		expect(readGraphql('[]')).toBeNull();
	});

	test('JSON is set out with the names that go in it', () => {
		expect(formatJson('{"a":{{id}},"b":"{{name}}"}')).toEqual({
			text: '{\n  "a": {{id}},\n  "b": "{{name}}"\n}',
		});
		expect(formatJson('{"a":}')).toHaveProperty('error');
	});
});

describe('who asks', () => {
	test('is read out of the headers', () => {
		const of = (header: string) =>
			authOf(entryOf(`GET http://x\n${header}`));

		expect(of('')).toMatchObject({ kind: 'none' });
		expect(of('Authorization: Bearer {{secret:T}}')).toEqual({
			kind: 'bearer',
			name: '',
			value: '{{secret:T}}',
		});
		expect(of('Authorization: Basic ana:{{secret:P}}')).toEqual({
			kind: 'basic',
			name: 'ana',
			value: '{{secret:P}}',
		});
		expect(of('Authorization: Basic YTpi')).toMatchObject({
			name: 'a',
			value: 'b',
		});
		expect(of('X-Api-Key: k')).toEqual({
			kind: 'key',
			name: 'X-Api-Key',
			value: 'k',
		});
		expect(of('Authorization: Digest x')).toMatchObject({ kind: 'other' });
	});

	test('changes the header it needs and no other', () => {
		const bearer = setAuth('GET http://x\nA: b', 0, {
			kind: 'bearer',
			name: '',
			value: 't',
		});

		expect(bearer).toBe('GET http://x\nA: b\nAuthorization: Bearer t');

		const key = setAuth(bearer, 0, { kind: 'key', name: '', value: 'k' });

		expect(key).toBe('GET http://x\nA: b\nX-API-Key: k');
		expect(setAuth(key, 0, { kind: 'none', name: '', value: '' })).toBe(
			'GET http://x\nA: b',
		);
	});
});
