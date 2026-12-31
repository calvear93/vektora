import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, test } from 'vitest';
import { rainbowColumns } from './rainbow-columns.extension.ts';

let view: EditorView | undefined;

const coloured = (doc: string, separator?: string) => {
	view = new EditorView({
		parent: document.body,
		state: EditorState.create({
			doc,
			extensions: rainbowColumns(separator),
		}),
	});

	return [...view.contentDOM.querySelectorAll('[class*="cm-column-"]')].map(
		(mark) => `${mark.textContent}${mark.className.at(-1)}`,
	);
};

describe(rainbowColumns, () => {
	// hooks
	afterEach(() => {
		view?.destroy();
		view = undefined;
	});

	// tests
	test('each field has the colour of its column, the ones in quotes too', () => {
		expect(coloured('a;b;c\n1;"x;y";\n;2')).toStrictEqual([
			'a0',
			'b1',
			'c2',
			'10',
			'"x;y"1',
			'21',
		]);
	});

	test('the sixth column has the colour of the first', () => {
		expect(coloured('a,b,c,d,e,f').at(-1)).toBe('f0');
	});

	test('the separator that is asked for is the one', () => {
		expect(coloured('a,b|c', '|')).toStrictEqual(['a,b0', 'c1']);
	});
});
