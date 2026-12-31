import { isolateHistory } from '@codemirror/commands';
import { EditorSelection, type EditorState } from '@codemirror/state';
import { type EditorView } from '@codemirror/view';
import { type TextAction } from '../../shortcuts/text-actions.ts';
import { CHANGES, isOfLines, LINES } from './text-case.model.ts';

interface Part {
	from: number;
	to: number;
}

/** What is written with no space in it around a place: an address, a text in base 64. */
const runAt = (state: EditorState, at: number): Part => {
	const line = state.doc.lineAt(at);
	const before = line.text
		.slice(0, at - line.from)
		.split(/\s/u)
		.at(-1)!;
	const [after = ''] = line.text.slice(at - line.from).split(/\s/u);

	return { from: at - before.length, to: at + after.length };
};

/** What is chosen, or what the cursor is on; what two cursors share goes once. */
const partsOf = (state: EditorState, action: TextAction): Part[] =>
	state.selection.ranges
		.map(({ empty, from, to }) => {
			if (!empty) return { from, to };

			return /From[A-Z]|To[A-Z]/u.test(action) || action === 'textSlug'
				? runAt(state, from)
				: (state.wordAt(from) ?? { from, to });
		})
		.filter(
			({ from, to }, index, all) =>
				from < to && from >= (all[index - 1]?.to ?? 0),
		);

/** The lines that are chosen, together where they touch; all of them where nothing is. */
const blocksOf = (state: EditorState, action: TextAction): Part[] => {
	const { doc, selection } = state;

	if (selection.ranges.every(({ empty }) => empty)) {
		// to join is with the next one: all of a text in a line is never what is meant
		if (action === 'textJoin') {
			const { from, number, to } = doc.lineAt(selection.main.from);

			return number < doc.lines
				? [{ from, to: doc.line(number + 1).to }]
				: [];
		}

		// the end of line a file ends with is not a line of it
		const last = doc.line(doc.lines);
		const hasEnd = last.length === 0 && doc.lines > 1;

		return [{ from: 0, to: hasEnd ? last.from - 1 : doc.length }];
	}

	const blocks: Part[] = [];

	for (const { empty, from, to } of selection.ranges) {
		if (empty) continue;

		const end = doc.lineAt(to);
		const start = doc.lineAt(from);
		// a selection that ends where a line starts has nothing of it
		const stop =
			to === end.from && end.number > start.number
				? end.from - 1
				: end.to;
		const before = blocks.at(-1);

		if (before && start.from <= before.to + 1)
			before.to = Math.max(before.to, stop);
		else blocks.push({ from: start.from, to: stop });
	}

	return blocks;
};

/**
 * Writes what is chosen in another way: in capitals, with no accents, in order. With
 * nothing chosen it is the word at each cursor, or every line for what is of lines. It is
 * undone at once.
 *
 * @param view - the editor
 * @param action - what is done
 *
 * @returns whether it could: not where it only reads, nor with a text that is not what
 * the action undoes
 */
export const changeText = (view: EditorView, action: TextAction) => {
	const { state } = view;

	if (state.readOnly) return false;

	const isLines = isOfLines(action);
	const parts = isLines ? blocksOf(state, action) : partsOf(state, action);
	const changes = [];
	const ranges = [];
	let moved = 0;

	for (const { from, to } of parts) {
		const before = state.sliceDoc(from, to);
		// an editor may join its lines with other ends: here they are always one letter
		const text = before.replaceAll(state.lineBreak, '\n');
		const made = isLines
			? LINES[action](text.split('\n')).join('\n')
			: CHANGES[action](text);

		if (made === undefined) return false;

		const insert = state.toText(made);

		if (made !== text) changes.push({ from, insert, to });
		ranges.push(
			EditorSelection.range(
				from + moved,
				from + moved + (made === text ? to - from : insert.length),
			),
		);
		if (made !== text) moved += insert.length - (to - from);
	}

	if (changes.length === 0) return true;

	view.dispatch({
		annotations: isolateHistory.of('full'),
		changes,
		scrollIntoView: true,
		selection: EditorSelection.create(ranges),
		userEvent: 'input.transform',
	});

	return true;
};
