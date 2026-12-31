import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, test } from 'vitest';
import {
	guideLevels,
	indentGuides,
	indentOf,
	indentStep,
} from './indent-guides.extension.ts';

let view: EditorView | undefined;

/** An editor with a text, and the levels drawn in each of its lines. */
const drawn = (doc: string, tabSize = 4) => {
	view = new EditorView({
		parent: document.body,
		state: EditorState.create({
			doc,
			extensions: [EditorState.tabSize.of(tabSize), indentGuides],
		}),
	});

	return [...view.contentDOM.querySelectorAll<HTMLElement>('.cm-line')].map(
		(line) =>
			line.classList.contains('cm-indent-guides')
				? `${line.style.getPropertyValue('--indent-levels')}×${line.style.getPropertyValue('--indent-step')}`
				: '',
	);
};

afterEach(() => {
	view?.destroy();
	view = undefined;
});

describe('the indentation of a text', () => {
	test('is counted in columns: a tab goes to the next stop', () => {
		expect(indentOf('\t\ta', 4)).toBe(8);
		expect(indentOf('  \ta', 4)).toBe(4);
		expect(indentOf('      a', 4)).toBe(6);
		expect(indentOf('a', 4)).toBe(0);
		expect(indentOf('', 4)).toBeUndefined();
		expect(indentOf('  \t ', 4)).toBeUndefined();
	});

	test('a level is a tab, or the fewest spaces a line has', () => {
		expect(indentStep(['a', '\tb', '    c'], 8)).toBe(8);
		expect(indentStep(['a', '  b', '    c'], 4)).toBe(2);
		expect(indentStep(['a', '    b', '        c'], 2)).toBe(4);
		// the star of a comment is one space in
		expect(indentStep(['/*', ' * a', ' */', '    b'], 2)).toBe(4);
		expect(indentStep(['a', 'b'], 4)).toBe(4);
	});

	test('an empty line is in the block that goes on through it', () => {
		expect(guideLevels([0, 4, undefined, 4, 0], 4)).toStrictEqual([
			0, 1, 1, 1, 0,
		]);
		// a level deeper than the shallower of the lines around it
		expect(guideLevels([0, 4, 8, undefined, 0], 4)).toStrictEqual([
			0, 1, 2, 1, 0,
		]);
		expect(guideLevels([0, undefined, 4], 4)).toStrictEqual([0, 1, 1]);
		// with nothing above or below, it draws none
		expect(guideLevels([undefined, 4, undefined], 4)).toStrictEqual([
			0, 1, 0,
		]);
		// what is not a whole level draws none of its own
		expect(guideLevels([6, 3], 4)).toStrictEqual([1, 0]);
	});
});

describe('the guides of an editor', () => {
	test('each line draws its levels, a step apart', () => {
		expect(
			drawn('if (a) {\n\tb();\n\n\tif (c) {\n\t\td();\n\t}\n}\n'),
		).toStrictEqual(['', '1×4', '1×4', '1×4', '2×4', '1×4', '', '']);
	});

	test('a text indented with spaces has the step it uses', () => {
		expect(drawn('a:\n  b:\n    c: 1\n', 8)).toStrictEqual([
			'',
			'1×2',
			'2×2',
			'',
		]);
	});

	test('they follow what is written, and the width of a tab', () => {
		drawn('a\nb\n');
		view!.dispatch({ changes: { from: 2, insert: '\t\t' } });

		const levels = () =>
			[...view!.contentDOM.querySelectorAll<HTMLElement>('.cm-line')].map(
				(line) => line.style.getPropertyValue('--indent-levels'),
			);

		expect(levels()).toStrictEqual(['', '2', '']);
	});
});
