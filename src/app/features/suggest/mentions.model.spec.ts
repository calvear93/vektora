import { expect, test } from 'vitest';
import { fileMentions, type Mention, mentionsFor } from './mentions.model.ts';

const TITLES = { files: 'Files', git: 'Git', open: 'Open', tables: 'Tables' };
const files = fileMentions(['src/app/main.ts', 'docs/my notes.md']);
const branch: Mention = {
	id: 'branch:main',
	insert: 'the branch `main` ',
	kind: 'branch',
	name: 'main',
};

test('a file is named as the agent reads it, and its folders too', () => {
	expect(files.map(({ insert, kind }) => [kind, insert])).toStrictEqual([
		['folder', '@src/ '],
		['folder', '@src/app/ '],
		['folder', '@docs/ '],
		['file', '@src/app/main.ts '],
		['file', '@"docs/my notes.md" '],
	]);
	expect(files[3]).toMatchObject({ name: 'main.ts', origin: 'src/app' });
});

test('the best of each group goes under its name', () => {
	const found = mentionsFor(
		[
			['files', files],
			['git', [branch]],
			['tables', []],
		],
		'main',
		TITLES,
	);

	expect(found.map(({ group, name }) => [group, name])).toStrictEqual([
		['Files', 'main.ts'],
		['Git', 'main'],
	]);
});

test('a group alone has no name, and what is open is not told twice', () => {
	const [file] = files.slice(3);

	expect(mentionsFor([['files', files]], 'main', TITLES)).toStrictEqual([file]);
	expect(
		mentionsFor(
			[
				['files', files],
				['open', [{ ...file!, id: 'open' }]],
			],
			'main.ts',
			TITLES,
		).map(({ name }) => name),
	).toStrictEqual(['main.ts']);
});
