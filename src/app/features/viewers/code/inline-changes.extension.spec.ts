import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, test } from 'vitest';
import {
	changeGutter,
	changesOf,
	goToChange,
	setBase,
} from './change-gutter.extension.ts';
import { lettersOf, totalsOf } from './change-gutter.model.ts';
import { inlineChanges } from './inline-changes.extension.ts';

let view: EditorView | undefined;

const editor = (doc: string, base: string, foldsRemoved = false) => {
	view = new EditorView({
		parent: document.body,
		state: EditorState.create({
			doc,
			extensions: [
				changeGutter(),
				inlineChanges({
					foldsRemoved,
					label: (count) => `${count} gone`,
				}),
			],
		}),
	});
	view.dispatch({ effects: setBase.of(base) });

	return view;
};

const all = (selector: string) =>
	[...view!.dom.querySelectorAll(selector)].map(
		(element) => element.textContent,
	);

afterEach(() => {
	view?.destroy();
	view = undefined;
});

describe('the changes among the lines', () => {
	test('mark what came and what is another, with the words that changed', () => {
		editor('one\nnew\ntwo hats\nthree\n', 'one\ntwo cats\nthree\n');

		expect(all('.cm-goneLines > div')).toEqual(['two cats']);
		expect(all('.cm-goneLetters')).toEqual(['c']);
		expect(
			[...all('.cm-lineAdded'), ...all('.cm-lineChanged')].length,
		).toBe(2);
		expect(all('.cm-lineLetters')).toEqual(['h']);
	});

	test('what went is drawn where it was, at the start and at the end too', () => {
		editor('two\n', 'one\ntwo\nthree\n');

		expect(all('.cm-goneLines')).toEqual(['one', 'three']);
		expect(
			view!.contentDOM.firstElementChild?.classList.contains(
				'cm-goneLines',
			),
		).toBe(true);
		expect(view!.dom.querySelector('.cm-goneLines')).toHaveAttribute(
			'aria-label',
			'1 gone',
		);
	});

	test('what went is never in the text: it is neither saved nor copied', () => {
		const made = editor('two\n', 'one\ntwo\nthree\n');

		expect(made.state.doc.toString()).toBe('two\n');
		made.dispatch({
			selection: { anchor: 0, head: made.state.doc.length },
		});
		expect(made.state.sliceDoc(0, made.state.doc.length)).toBe('two\n');
	});

	test('follow the text as it is written', () => {
		const made = editor('one\n', 'one\ntwo\n');

		expect(all('.cm-goneLines')).toEqual(['two']);
		made.dispatch({ changes: { from: 4, insert: 'two\n' } });
		expect(all('.cm-goneLines')).toEqual([]);
	});

	test('one is gone to after another, and round to the first', () => {
		const made = editor(
			'ONE\ntwo\nthree\nFOUR\n',
			'one\ntwo\nthree\nfour\n',
		);
		const line = () =>
			made.state.doc.lineAt(made.state.selection.main.head).number;

		// the page of a test tells of its selection while the editor is changing it
		made.focus = () => undefined;

		expect(goToChange(1)(made)).toBe(true);
		expect(line()).toBe(4);
		goToChange(1)(made);
		expect(line()).toBe(1);
		goToChange(-1)(made);
		expect(line()).toBe(4);
	});

	test('what went with nothing in its place is a bar that opens and folds again', () => {
		editor('two\nthree\n', 'one\nuno\ntwo\ntres\n', true);

		const bar = () =>
			view!.dom.querySelector<HTMLButtonElement>('.cm-goneBar');

		// a line that is another now is not folded
		expect(all('.cm-goneLines > div')).toEqual(['tres']);
		expect(bar()?.textContent).toBe('2 gone');
		bar()?.click();
		expect(bar()?.getAttribute('aria-expanded')).toBe('true');
		expect(all('.cm-goneLines > div')).toEqual(['one', 'uno', 'tres']);
		bar()?.click();
		expect(all('.cm-goneLines > div')).toEqual(['tres']);
	});
});

test('of lines that took the place of others, the rest came or went', () => {
	const made = editor('ONE\nTWO\nTHREE\n', 'one\n');

	expect(totalsOf(changesOf(made.state).changes)).toEqual({
		added: 2,
		changed: 1,
		removed: 0,
	});
	expect(lettersOf([], ['a'])).toEqual({ before: [], now: [] });
});
