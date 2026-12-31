import { history, undo } from '@codemirror/commands';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, expect, test } from 'vitest';
import { changeText } from './text-tools.ts';

let view: EditorView | undefined;

const open = (
	doc: string,
	ranges: Array<[from: number, to: number]>,
	readOnly = false,
) => {
	view = new EditorView({
		state: EditorState.create({
			doc,
			selection: EditorSelection.create(
				ranges.map(([from, to]) => EditorSelection.range(from, to)),
			),
			extensions: [
				history(),
				EditorState.allowMultipleSelections.of(true),
				EditorState.readOnly.of(readOnly),
			],
		}),
	});

	return view;
};

const textOf = (editor: EditorView) => editor.state.doc.toString();
const chosen = (editor: EditorView) =>
	editor.state.selection.ranges.map(({ from, to }) =>
		editor.state.sliceDoc(from, to),
	);

afterEach(() => {
	view?.destroy();
	view = undefined;
});

test('each part that is chosen changes, stays chosen, and is undone at once', () => {
	const editor = open('straße x año y', [
		[0, 6],
		[9, 12],
	]);

	expect(changeText(editor, 'textUpper')).toBe(true);
	expect(textOf(editor)).toBe('STRASSE x AÑO y');
	expect(chosen(editor)).toStrictEqual(['STRASSE', 'AÑO']);

	undo(editor);
	expect(textOf(editor)).toBe('straße x año y');
});

test('with nothing chosen it is the word at the cursor, once for two cursors', () => {
	const editor = open('un año más', [
		[4, 4],
		[5, 5],
	]);

	changeText(editor, 'textAccents');
	expect(textOf(editor)).toBe('un ano más');
	expect(chosen(editor)).toStrictEqual(['ano']);
});

test('what is read of a format takes all that has no space in it', () => {
	const editor = open('x SG9sYQ== y', [[4, 4]]);

	changeText(editor, 'textFromBase64');
	expect(textOf(editor)).toBe('x Hola y');
});

test('a text that is not of the format changes nothing', () => {
	const editor = open('hola%', [[0, 5]]);

	expect(changeText(editor, 'textFromUrl')).toBe(false);
	expect(textOf(editor)).toBe('hola%');
});

test('the lines are whole ones, and all of them with nothing chosen', () => {
	const some = open('c\nb\na\n', [[1, 4]]);

	changeText(some, 'textSort');
	expect(textOf(some)).toBe('b\nc\na\n');
	some.destroy();

	const all = open('c\nb\na\n', [[0, 0]]);

	changeText(all, 'textSort');
	expect(textOf(all)).toBe('a\nb\nc\n');
});

test('to join with nothing chosen is with the next line', () => {
	const editor = open('a\n  b\nc', [[0, 0]]);

	changeText(editor, 'textJoin');
	expect(textOf(editor)).toBe('a b\nc');
});

test('what only reads is left alone', () => {
	const editor = open('hola', [[0, 4]], true);

	expect(changeText(editor, 'textUpper')).toBe(false);
	expect(textOf(editor)).toBe('hola');
});
