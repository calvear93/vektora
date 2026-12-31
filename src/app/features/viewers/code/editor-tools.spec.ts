import { json } from '@codemirror/lang-json';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, test } from 'vitest';
import { sortKeys, surround } from './editor-tools.ts';
import { surroundings } from './surround.model.ts';

let view: EditorView | undefined;

const open = (
	doc: string,
	ranges: Array<[from: number, to: number]> = [[0, 0]],
	readOnly = false,
) => {
	view = new EditorView({
		state: EditorState.create({
			doc,
			selection: EditorSelection.create(
				ranges.map(([from, to]) => EditorSelection.range(from, to)),
			),
			extensions: [
				EditorState.allowMultipleSelections.of(true),
				EditorState.readOnly.of(readOnly),
				json(),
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

describe('to put a text in something', () => {
	test('what is chosen goes in, and is still chosen', () => {
		const editor = open('a one b', [[2, 5]]);

		expect(surround(editor, '(', 'a.ts')).toBe(true);
		expect(textOf(editor)).toBe('a (one) b');
		expect(chosen(editor)).toStrictEqual(['one']);
	});

	test('with nothing chosen it is the word at the cursor, once', () => {
		const editor = open('say hello now', [
			[5, 5],
			[7, 7],
			[11, 11],
		]);

		surround(editor, '"', 'a.ts');

		expect(textOf(editor)).toBe('say "hello" "now"');
		expect(chosen(editor)).toStrictEqual(['hello', 'now']);
	});

	test('a tag has its two names chosen, to write it once', () => {
		const editor = open('hi', [[0, 2]]);

		surround(editor, 'tag', 'a.html');

		expect(textOf(editor)).toBe('<div>hi</div>');
		expect(chosen(editor)).toStrictEqual(['div', 'div']);
	});

	test('whole lines go in a block, a level deeper, with what to say chosen', () => {
		const doc = 'fn(() => {\n\tone();\n\n\t\ttwo();\n});\n';
		// up to the start of the last line, which has nothing chosen
		const editor = open(doc, [[13, doc.indexOf('});')]]);

		surround(editor, 'if', 'a.ts');

		expect(textOf(editor)).toBe(
			'fn(() => {\n\tif (condition) {\n\t\tone();\n\n\t\t\ttwo();\n\t}\n});\n',
		);
		expect(chosen(editor)).toStrictEqual(['condition']);
	});

	test('a block is written as its language does, with what the file is indented', () => {
		const editor = open('def a():\n  one()\n', [[12, 12]]);

		surround(editor, 'try', 'a.py');

		expect(textOf(editor)).toBe(
			'def a():\n  try:\n    one()\n  except Exception as error:\n    raise\n',
		);
	});

	test('a text that is only read, or a language with no such block, stays', () => {
		expect(surround(open('one', [[0, 3]], true), '"', 'a.ts')).toBe(false);
		expect(surround(open('one', [[0, 3]]), 'try', 'a.json')).toBe(false);
		expect(textOf(view!)).toBe('one');
	});

	test('what is offered is what the language has', () => {
		expect(surroundings('html')).toContain('tag');
		expect(surroundings('rust')).toContain('if');
		expect(surroundings('rust')).not.toContain('try');
		expect(surroundings(undefined)).toStrictEqual([
			'"',
			"'",
			'`',
			'(',
			'[',
			'{',
		]);
	});
});

describe('to sort the keys', () => {
	test('of the whole text, or of the object that is chosen', () => {
		const whole = open('{"b":{"d":1,"c":2},"a":3}');

		expect(sortKeys(whole)).toBe(true);
		expect(textOf(whole)).toBe('{"a":3,"b":{"c":2,"d":1}}');

		const part = open('{"b":{"d":1,"c":2},"a":3}', [[5, 18]]);

		sortKeys(part);

		expect(textOf(part)).toBe('{"b":{"c":2,"d":1},"a":3}');
	});

	test('says when it is not JSON, and changes nothing', () => {
		const editor = open('{"b":1, /* why */ "a":2}');

		expect(sortKeys(editor)).toBe(false);
		expect(textOf(editor)).toBe('{"b":1, /* why */ "a":2}');
	});
});
