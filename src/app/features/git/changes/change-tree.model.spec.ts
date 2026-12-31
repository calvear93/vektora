import { describe, expect, test } from 'vitest';
import { isFolder, treeOrder, treeRows } from './change-tree.model.ts';

const files = [
	'src/app/b.ts',
	'readme.md',
	'src/app/git/a10.ts',
	'src/app/git/a2.ts',
	'docs/deep/only/one.md',
	'src-tauri/x.rs',
].map((path) => ({ path }));

const drawn = (closed: string[] = []) =>
	treeRows(files, new Set(closed)).map((row) =>
		isFolder(row)
			? `${'  '.repeat(row.depth)}${row.isOpen ? '-' : '+'} ${row.name} (${row.files.length})`
			: `${'  '.repeat(row.depth)}${row.file.path.split('/').at(-1)}`,
	);

describe('the tree of changes', () => {
	test('folders go first, by name, and one that only holds another goes with it', () => {
		expect(drawn()).toStrictEqual([
			'- docs/deep/only (1)',
			'  one.md',
			'- src/app (3)',
			'  - git (2)',
			'    a2.ts',
			'    a10.ts',
			'  b.ts',
			'- src-tauri (1)',
			'  x.rs',
			'readme.md',
		]);
	});

	test('what is in a closed folder is counted and not drawn', () => {
		expect(drawn(['src/app', 'docs/deep/only'])).toStrictEqual([
			'+ docs/deep/only (1)',
			'+ src/app (3)',
			'- src-tauri (1)',
			'  x.rs',
			'readme.md',
		]);
		// the folder is known by its whole path, not by its name
		expect(drawn(['git'])).toStrictEqual(drawn());
	});

	test('the files are gone through as the tree shows them', () => {
		expect(treeOrder(files).map(({ path }) => path)).toStrictEqual([
			'docs/deep/only/one.md',
			'src/app/git/a2.ts',
			'src/app/git/a10.ts',
			'src/app/b.ts',
			'src-tauri/x.rs',
			'readme.md',
		]);
		expect(treeRows([], new Set())).toStrictEqual([]);
	});
});
