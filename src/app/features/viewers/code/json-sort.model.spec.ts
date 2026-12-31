import { describe, expect, test } from 'vitest';
import { sortJsonKeys } from './json-sort.model.ts';

describe('the keys of a JSON, in order', () => {
	test('the entries change places, and what is between them does not', () => {
		expect(
			sortJsonKeys(
				'{\r\n  "b": 1.50,\r\n\r\n  "a": { "z": [3, 1], "c" : "}," }\r\n}\r\n',
			),
		).toBe(
			'{\r\n  "a": { "c" : "},", "z": [3, 1] },\r\n\r\n  "b": 1.50\r\n}\r\n',
		);
	});

	test('those of the objects in a list are too, and the list stays', () => {
		expect(sortJsonKeys('[{"b":1,"a":2},[],{}, null]')).toBe(
			'[{"a":2,"b":1},[],{}, null]',
		);
	});

	test('a number is written as it was, and a quote in a key is of the key', () => {
		expect(
			sortJsonKeys(String.raw`{"n":12345678901234567890,"a\"":1e3}`),
		).toBe(String.raw`{"a\"":1e3,"n":12345678901234567890}`);
	});

	test('what is not JSON is left alone: with a comment, or half written', () => {
		expect(sortJsonKeys('{ // why\n "b": 1, "a": 2 }')).toBeUndefined();
		expect(sortJsonKeys('{ "b": 1,')).toBeUndefined();
		expect(sortJsonKeys('')).toBeUndefined();
	});

	test('one far too deep is left alone, and does not break the app', () => {
		expect(
			sortJsonKeys('['.repeat(5000) + ']'.repeat(5000)),
		).toBeUndefined();
	});
});
