import { type StreamParser, StringStream } from '@codemirror/language';
import { describe, expect, test } from 'vitest';
import { log } from './log.mode.ts';

/** The tokens of a line that have a style. */
const read = (line: string) => {
	const parser = log as StreamParser<unknown>;
	const state = parser.startState!(4);
	const tokens: Array<[text: string, style: string]> = [];
	const stream = new StringStream(line, 4, 4);

	while (!stream.eol()) {
		const style = parser.token(stream, state);

		if (style) tokens.push([stream.current(), style]);
		stream.start = stream.pos;
	}

	return tokens;
};

describe('the grammar of logs', () => {
	test('tells when, how bad, from where and what', () => {
		expect(
			read(
				'2026-12-25T10:00:00.123Z ERROR [api.users] took=35ms url=https://api.example.com/users/1 "no answer"',
			),
		).toStrictEqual([
			['2026-12-25T10:00:00.123Z', 'comment'],
			['ERROR', 'invalid'],
			['[api.users]', 'typeName'],
			['took', 'propertyName'],
			['35ms', 'number'],
			['url', 'propertyName'],
			['https://api.example.com/users/1', 'link'],
			['"no answer"', 'string'],
		]);
	});

	test.each([
		['WARN', 'labelName'],
		['INFO', 'keyword'],
		['DEBUG', 'comment'],
		['FATAL', 'invalid'],
	])('%s has a colour of its own', (level, style) => {
		expect(read(`10:00:01,250 ${level} started`)).toStrictEqual([
			['10:00:01,250', 'comment'],
			[level, style],
		]);
	});

	test('reads the lines of web servers and of the system', () => {
		expect(
			read(
				'10.0.0.7 - - [25/Dec/2026:10:00:00 +0000] "GET /users HTTP/1.1" 200 512',
			),
		).toStrictEqual([
			['10.0.0.7', 'atom'],
			['[25/Dec/2026:10:00:00 +0000]', 'comment'],
			['"GET /users HTTP/1.1"', 'string'],
			['200', 'number'],
			['512', 'number'],
		]);
		expect(read('Dec 25 10:00:00 host kernel: ok')[0]).toStrictEqual([
			'Dec 25 10:00:00',
			'comment',
		]);
	});

	test('tells an error from the lines of its trace', () => {
		expect(read('java.io.IOException: closed')[0]).toStrictEqual([
			'java.io.IOException',
			'invalid',
		]);
		expect(read('    at readUser (/app/users.ts:12:4)')).toStrictEqual([
			['    at ', 'comment'],
			['readUser', 'variableName'],
			[' (/app/users.ts:12:4)', 'comment'],
		]);
		expect(read('  File "/app/main.py", line 3, in run')).toStrictEqual([
			['  File ', 'comment'],
			['"/app/main.py"', 'string'],
			[', line ', 'comment'],
			['3', 'number'],
		]);
	});

	test('an apostrophe does not open a text', () => {
		expect(read("it doesn't answer, it can't")).toStrictEqual([]);
	});
});
