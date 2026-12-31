import { describe, expect, test } from 'vitest';
import { diffText } from '../../diff-engine/diff.model.ts';
import { type GitFile, type GitStatus } from '../git.model.ts';
import {
	fileAt,
	noteLines,
	notesText,
	planPart,
	type ReviewNote,
	reviewFiles,
	wholeBlock,
} from './review.model.ts';

const file = (
	path: string,
	staged: GitFile['staged'],
	unstaged: GitFile['unstaged'],
	conflict = false,
): GitFile => ({
	conflict,
	conflictKind: null,
	originalPath: null,
	path,
	staged,
	unstaged,
});

const status = {
	files: [
		file('a.ts', 'modified', 'modified'),
		file('b.ts', null, 'untracked'),
		file('c.ts', null, 'modified', true),
	],
} as GitStatus;

test('a file with changes staged and not is gone through twice', () => {
	const files = reviewFiles(status);

	expect(files.map(({ path, source }) => `${source} ${path}`)).toStrictEqual([
		'unstaged a.ts',
		'unstaged b.ts',
		'staged a.ts',
	]);
	expect(fileAt(files, files[1], 1)?.source).toBe('staged');
	expect(fileAt(files, files[2], 1)).toBeUndefined();
	expect(fileAt(files, { path: 'gone', source: 'staged' }, 1)).toBe(files[0]);
});

describe('taking a part of a change', () => {
	const original = 'one\r\ntwo\r\nthree\r\nfour\r\n';
	const modified = 'one\n2\nthree\n4\n';
	const diff = diffText(original.replaceAll('\r', ''), modified);
	const versions = { modifiedId: 'after', original, originalId: 'before' };

	test('what is staged is written over what was staged, with its breaks', () => {
		expect(
			planPart('stage', versions, modified, diff, wholeBlock(diff, 0)),
		).toStrictEqual({
			expected: 'before',
			kind: 'part',
			target: 'index',
			text: 'one\r\n2\r\nthree\r\nfour\r\n',
		});
	});

	test('what is discarded is written over the file', () => {
		expect(
			planPart('discard', versions, modified, diff, wholeBlock(diff, 1)),
		).toStrictEqual({
			expected: 'after',
			kind: 'part',
			target: 'file',
			text: 'one\n2\nthree\nfour\n',
		});
		expect(
			planPart('unstage', versions, modified, diff, wholeBlock(diff, 1)),
		).toMatchObject({ expected: 'after', target: 'index' });
	});

	test('all of a file that is new goes with the file', () => {
		const added = diffText('', 'a\nb\n');

		expect(
			planPart(
				'stage',
				{ modifiedId: 'after', original: '', originalId: null },
				'a\nb\n',
				added,
				wholeBlock(added, 0),
			),
		).toStrictEqual({ kind: 'whole' });
	});
});

test('the notes are told by file and by line, with what they are about', () => {
	const note = (path: string, from: number, text: string): ReviewNote => ({
		code: 'const a = 1;',
		dir: '/repo',
		from,
		id: `${path}${from}`,
		lines: 1,
		path,
		side: path === 'a.ts' ? 'a' : 'b',
		text,
		to: from,
	});

	expect(
		notesText([note('b.ts', 4, 'Name it.'), note('a.ts', 1, 'Why?')], {
			intro: 'Review:',
			removed: 'removed',
		}),
	).toBe(
		[
			'Review:',
			'a.ts:2 (removed)\n> const a = 1;\nWhy?',
			'b.ts:5\n> const a = 1;\nName it.',
		].join('\n\n'),
	);
	expect(noteLines('short')).toBe(2);
	expect(noteLines('x'.repeat(900))).toBe(5);
});
