import { describe, expect, test } from 'vitest';
import {
	bestOf,
	foldersOf,
	messageOf,
	tokenAt,
	withFiles,
	withToken,
} from './composer.model.ts';

const named = (text: string, caret = text.length) => tokenAt(text, caret);

describe('what is being named in a message', () => {
	test('is a command only at its start', () => {
		expect(named('/rev')).toEqual({
			kind: 'command',
			query: 'rev',
			start: 0,
		});
		expect(named('see /rev')).toBeUndefined();
		expect(named('/review src')).toBeUndefined();
		// a path of another system is not a command
		expect(named('/home/x')).toBeUndefined();
	});

	test('is a file after an at sign that starts a word', () => {
		expect(named('look at @src/a')).toEqual({
			kind: 'file',
			query: 'src/a',
			start: 8,
		});
		expect(named('one\n(@')).toMatchObject({ query: '', start: 5 });
		expect(named('me@example')).toBeUndefined();
		expect(named('@src/a.ts and')).toBeUndefined();
		expect(named('@src/a.ts and', 4)).toMatchObject({ query: 'src' });
	});

	test('is written where it was named, with one space after it', () => {
		const token = named('see @ro then', 7)!;

		expect(withToken('see @ro then', token, '@src/routes.ts ')).toEqual({
			caret: 19,
			text: 'see @src/routes.ts then',
		});
	});
});

describe('the message that is sent', () => {
	test('names its files first, from the folder of the agent', () => {
		expect(
			messageOf(
				{
					files: ['C:/x/src/a.ts', 'D:/my shots/b.png'],
					text: '  why?\nsay it ',
				},
				'C:/x',
			),
		).toBe('@src/a.ts @"D:/my shots/b.png" why?\nsay it');
		expect(messageOf({ files: [], text: ' \n ' })).toBe('');
	});

	test('does not end in a name: the key that sends would choose a file', () => {
		expect(messageOf({ files: [], text: 'read @src/a.ts' })).toBe(
			'read @src/a.ts ',
		);
	});

	test('takes each file once, and no more than it can', () => {
		const draft = withFiles({ files: ['a'], text: '' }, ['b', 'a', 'b']);

		expect(draft.files).toEqual(['a', 'b']);
		expect(
			withFiles(
				draft,
				Array.from({ length: 90 }, (_, index) => `f${index}`),
			).files,
		).toHaveLength(50);
	});
});

describe('what is offered', () => {
	const files = ['src/api/routes.ts', 'docs/', 'src/router.ts', 'README.md'];

	test('is what says it best first', () => {
		const best = (query: string) => bestOf(files, query, (path) => path, 9);

		expect(best('rout')).toEqual(['src/router.ts', 'src/api/routes.ts']);
		expect(best('src/r')[0]).toBe('src/router.ts');
		expect(best('sapi')).toEqual(['src/api/routes.ts']);
		expect(best('zzz')).toEqual([]);
		expect(best('')).toHaveLength(4);
	});

	test('has the folders of the files, each once', () => {
		expect(foldersOf(['a/b/c.ts', 'a/d.ts', 'e.ts'])).toEqual([
			'a/',
			'a/b/',
		]);
	});
});
