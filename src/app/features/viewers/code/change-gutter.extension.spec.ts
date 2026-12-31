import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, test } from 'vitest';
import {
	changeGutter,
	changesOf,
	openChange,
	revertOf,
	setBase,
} from './change-gutter.extension.ts';

const BASE = 'one\ntwo\nthree\nfour\n';

let view: EditorView | undefined;

const editor = (doc: string, base: string | null = BASE) => {
	view = new EditorView({
		parent: document.body,
		state: EditorState.create({ doc, extensions: [changeGutter()] }),
	});
	view.dispatch({ effects: setBase.of(base) });

	return view;
};

const kinds = (of: EditorView) =>
	changesOf(of.state).changes.map(({ kind }) => kind);

/** The text once a change is put back. */
const reverted = (doc: string, place: number) => {
	const made = editor(doc);
	const change = changesOf(made.state).changes[place];

	made.dispatch({ changes: revertOf(made.state, change!) });

	return made.state.doc.toString();
};

afterEach(() => {
	view?.destroy();
	view = undefined;
});

describe('the marks of what changed', () => {
	test('there are none until the editor is told what the repository has', () => {
		expect(kinds(editor('anything', null))).toEqual([]);
		expect(kinds(editor(BASE))).toEqual([]);
	});

	test('follow the text as it is written', () => {
		const made = editor(BASE);

		made.dispatch({ changes: { from: 0, insert: 'zero\n' } });

		expect(kinds(made)).toEqual(['added']);

		made.dispatch({ changes: { from: 0, to: 5 } });

		expect(kinds(made)).toEqual([]);
	});

	test('a change opens in a box under its lines, with what it said before', () => {
		const made = editor('one\nTWO\nthree\nfour\n');

		made.dispatch({ effects: openChange.of(0) });

		const box = made.dom.querySelector('.cm-changeBox');

		expect(box).toHaveAttribute('data-kind', 'changed');
		expect(
			[...(box?.querySelectorAll('pre > span') ?? [])].map(
				(line) => line.textContent,
			),
		).toEqual(['−two\n', '+TWO\n']);

		// its button puts the lines back, and the box goes with the change
		box?.querySelector<HTMLButtonElement>(
			'button[title="Revert"]',
		)?.click();

		expect(made.state.doc.toString()).toBe(BASE);
		expect(made.dom.querySelector('.cm-changeBox')).toBeNull();
	});

	test('its arrows go to the next change and round to the first', () => {
		const made = editor('ONE\ntwo\nthree\nFOUR\n');

		made.dispatch({ effects: openChange.of(0) });
		// the page of a test lays nothing out, so there is nowhere to scroll to
		Element.prototype.scrollIntoView ??= () => undefined;

		const next = () =>
			made.dom
				.querySelector<HTMLButtonElement>('button[title="Next change"]')
				?.click();

		next();
		expect(changesOf(made.state).open).toBe(1);
		next();
		expect(changesOf(made.state).open).toBe(0);
	});

	test('writing closes the box that was open', () => {
		const made = editor('one\nTWO\nthree\nfour\n');

		made.dispatch({ effects: openChange.of(0) });
		made.dispatch({ changes: { from: 0, insert: 'x' } });

		expect(changesOf(made.state).open).toBeNull();
	});
});

describe('putting a change back', () => {
	test('gives the text the repository has, whatever the kind of change', () => {
		expect(reverted('one\nTWO\nthree\nfour\n', 0)).toBe(BASE);
		expect(reverted('one\ntwo\nextra\nthree\nfour\n', 0)).toBe(BASE);
		expect(reverted('one\nfour\n', 0)).toBe(BASE);
		expect(reverted('two\nthree\nfour\n', 0)).toBe(BASE);
		// new lines at the very end, with no line break after them
		expect(reverted('one\ntwo\nthree\nfour\nfive', 0)).toBe(BASE);
		// the first of two: the other one stays
		expect(reverted('ONE\ntwo\nthree\nFOUR\n', 0)).toBe(
			'one\ntwo\nthree\nFOUR\n',
		);
	});
});
