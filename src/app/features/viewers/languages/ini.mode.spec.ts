import { StringStream } from '@codemirror/language';
import { describe, expect, test } from 'vitest';
import { ini } from './ini.mode.ts';

/** Every piece of a text that has a colour, as `piece:colour`. */
const read = (text: string) => {
	const state = ini.startState!(4);

	return text.split('\n').flatMap((line) => {
		const stream = new StringStream(line, 4, 4);
		const pieces: string[] = [];

		while (!stream.eol()) {
			stream.start = stream.pos;

			const colour = ini.token(stream, state);

			expect(stream.pos).toBeGreaterThan(stream.start);
			if (colour) pieces.push(`${stream.current()}:${colour}`);
		}

		return pieces;
	});
};

describe('ini', () => {
	test('sections, names, values and comments are told apart', () => {
		expect(
			read('; one\n[server]\nport=8080\non = true ; yes\nurl = a#b'),
		).toEqual([
			'; one:comment',
			'[server]:heading',
			'port:propertyName',
			'=:operator',
			'8080:number',
			'on:propertyName',
			'=:operator',
			'true:atom',
			'; yes:comment',
			'url:propertyName',
			'=:operator',
			'a#b:string',
		]);
	});

	test('a value may be quoted, name others, and go on in the next line', () => {
		expect(
			read('export A="x ; y"\nneeds =\n    requests>=2\nB=${HOME}/b'),
		).toEqual([
			'export:keyword',
			'A:propertyName',
			'=:operator',
			'"x ; y":string',
			'needs:propertyName',
			'=:operator',
			'requests>=2:string',
			'B:propertyName',
			'=:operator',
			'${HOME}:variableName.special',
			'/b:string',
		]);
	});

	test('a list of paths has no names', () => {
		expect(read('node_modules/\n# built\n*.log')).toEqual([
			'# built:comment',
		]);
	});
});
