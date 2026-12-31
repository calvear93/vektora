import { indentUnit } from '@codemirror/language';
import { EditorSelection, type EditorState } from '@codemirror/state';
import { type EditorView } from '@codemirror/view';
import { languageOf } from '../language.model.ts';
import { sortJsonKeys } from './json-sort.model.ts';
import {
	surrounded,
	surroundedLines,
	type SurroundWith,
} from './surround.model.ts';

/** What a level of a text is written with, by its own lines. */
const levelOf = (state: EditorState) => {
	for (let line = 1; line <= Math.min(state.doc.lines, 400); line += 1) {
		const start = /^(?:\t| {2,8})(?=\S)/u.exec(state.doc.line(line).text);

		if (start) return start[0];
	}

	return state.facet(indentUnit);
};

/** The parts of a text that are worked on: what is chosen, or the word at the cursor. */
const partOf = (
	state: EditorState,
	{ from, to }: { from: number; to: number },
) => (from === to ? (state.wordAt(from) ?? { from, to }) : { from, to });

/**
 * Puts what is chosen inside something: the word at the cursor where nothing is, and
 * whole lines for a block.
 *
 * @param view - the editor
 * @param by - what it goes in
 * @param path - the file, whose language says how a block is written
 *
 * @returns whether it could
 */
export const surround = (view: EditorView, by: SurroundWith, path: string) => {
	const { state } = view;

	if (state.readOnly) return false;

	if (by === 'if' || by === 'try') {
		const { from, to } = state.selection.main;
		const first = state.doc.lineAt(from);
		const end = state.doc.lineAt(to);
		// a selection that ends where a line starts has nothing of it
		const last =
			to === end.from && end.number > first.number
				? state.doc.line(end.number - 1)
				: end;
		const made = surroundedLines(
			state.sliceDoc(first.from, last.to).split('\n'),
			{ by, indent: levelOf(state), language: languageOf(path) ?? '' },
		);

		if (!made) return false;

		view.dispatch({
			changes: { from: first.from, insert: made.text, to: last.to },
			scrollIntoView: true,
			selection: EditorSelection.create(
				made.chosen.map(([start, stop]) =>
					EditorSelection.range(
						first.from + start,
						first.from + stop,
					),
				),
			),
			userEvent: 'input.surround',
		});

		return true;
	}

	// each part moves the ones after it, so where they end is worked out here
	const parts = state.selection.ranges
		.map((range) => partOf(state, range))
		// two cursors in a word are one word
		.filter(({ from }, index, all) => from >= (all[index - 1]?.to ?? 0));
	const changes = [];
	const ranges = [];
	let moved = 0;

	for (const { from, to } of parts) {
		const { chosen, text } = surrounded(state.sliceDoc(from, to), by);

		changes.push({ from, insert: text, to });
		ranges.push(
			...chosen.map(([start, stop]) =>
				EditorSelection.range(
					from + moved + start,
					from + moved + stop,
				),
			),
		);
		moved += text.length - (to - from);
	}

	view.dispatch({
		changes,
		scrollIntoView: true,
		selection: EditorSelection.create(ranges),
		userEvent: 'input.surround',
	});

	return true;
};

/**
 * Puts in order the keys of the JSON that is chosen, or of the whole text.
 *
 * @param view - the editor
 *
 * @returns whether it is JSON; with comments it is not, and nothing changes
 */
export const sortKeys = (view: EditorView) => {
	const { main } = view.state.selection;
	const { from, to } = main.empty
		? { from: 0, to: view.state.doc.length }
		: main;
	const before = view.state.sliceDoc(from, to);
	const sorted = sortJsonKeys(before);

	if (view.state.readOnly || sorted === undefined) return false;
	if (sorted !== before)
		view.dispatch({
			changes: { from, insert: sorted, to },
			userEvent: 'input.sort',
		});

	return true;
};
