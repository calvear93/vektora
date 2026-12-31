import { describe, expect, test } from 'vitest';
import { looksOf } from './answer-looks.model.ts';

const NONE = { hasTable: false, hasTree: false, isImage: false };

describe('the views of the body of an answer', () => {
	test('JSON opens as JSON, then its tree and its table, and the text as it came', () => {
		expect(
			looksOf({
				...NONE,
				hasTable: true,
				hasTree: true,
				name: 'response.json',
			}),
		).toStrictEqual({
			kind: 'JSON',
			looks: ['text', 'tree', 'table', 'raw'],
		});
	});

	test('a page opens as it is seen, and has its HTML and its text', () => {
		expect(looksOf({ ...NONE, name: 'response.html' })).toStrictEqual({
			kind: 'HTML',
			looks: ['preview', 'text', 'raw'],
		});
	});

	test('XML has its own view', () => {
		expect(looksOf({ ...NONE, name: 'response.xml' }).kind).toBe('XML');
	});

	test('a plain text is offered once', () => {
		expect(looksOf({ ...NONE, name: 'response.txt' })).toStrictEqual({
			kind: undefined,
			looks: ['text'],
		});
	});

	test('a picture is only seen', () => {
		expect(
			looksOf({ ...NONE, isImage: true, name: 'response.txt' }).looks,
		).toStrictEqual(['preview']);
	});
});
