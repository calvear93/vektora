import { describe, expect, test } from 'vitest';
import { FILE_FIELD } from './drop.model.ts';
import { filesIn, pathsAsText } from './field-files.ts';

const clipboard = (types: string[], files: File[]) =>
	({ files, types }) as unknown as DataTransfer;

describe('files in a field', () => {
	// tests
	test('are taken when there is no text to paste', () => {
		const picture = new File(['x'], 'a.png', { type: 'image/png' });

		expect(filesIn(clipboard(['Files'], [picture]))).toStrictEqual([
			picture,
		]);
		expect(
			filesIn(clipboard(['text/plain', 'Files'], [picture])),
		).toStrictEqual([]);
		expect(filesIn(null)).toStrictEqual([]);
	});

	test('are written as paths, apart from the words around them', () => {
		expect(pathsAsText(['C:/a/b.ts'], 'See')).toBe(String.raw` C:\a\b.ts `);
		expect(pathsAsText(['C:/my docs/b.ts', '/a/c.ts'], 'See ')).toBe(
			String.raw`"C:\my docs\b.ts" /a/c.ts `,
		);
	});

	test('go only in the fields that say so', () => {
		document.body.innerHTML =
			'<textarea id="a" data-takes-files></textarea><textarea id="b"></textarea>';

		expect(document.querySelector(FILE_FIELD)?.id).toBe('a');
	});
});
