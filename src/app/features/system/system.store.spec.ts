import { describe, expect, test } from 'vitest';
import { DROPPED_FILES, droppedToOpen } from './system.store.ts';

describe('what is dropped on the window', () => {
	test('a folder opens as the project, and the files with it stay closed', () => {
		expect(
			droppedToOpen([
				{ kind: 'file', path: 'C:/a.txt' },
				{ kind: 'folder', path: 'C:/api' },
				{ kind: 'folder', path: 'C:/web' },
			]),
		).toStrictEqual({ files: [], folder: 'C:/api' });
	});

	test('files open, up to a few, and what cannot be opened is left out', () => {
		const many = Array.from({ length: 20 }, (_, index) => ({
			kind: 'file',
			path: `C:/${index}.txt`,
		}));
		const { files, folder } = droppedToOpen([
			{ kind: 'none', path: '//server/share' },
			...many,
		]);

		expect(folder).toBeUndefined();
		expect(files).toHaveLength(DROPPED_FILES);
		expect(files[0]).toBe('C:/0.txt');
	});

	test('nothing that can be opened opens nothing', () => {
		expect(
			droppedToOpen([{ kind: 'none', path: '//server/share' }]),
		).toStrictEqual({ files: [], folder: undefined });
	});
});
