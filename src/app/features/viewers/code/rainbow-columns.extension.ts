import { type Extension, RangeSetBuilder } from '@codemirror/state';
import {
	Decoration,
	type DecorationSet,
	EditorView,
	ViewPlugin,
	type ViewUpdate,
} from '@codemirror/view';
import { findSeparator, readSource } from '../csv/csv.source.ts';
import { BRACKET_COLOURS } from './rainbow-brackets.extension.ts';

/*
 * The columns of a CSV in colours, in its text: the same ones its table gives them.
 */

/** How far into a text it is read from its start: past it, from the first line in sight. */
const REACH = 2_000_000;

/** How much of a text tells what separates its fields. */
const TOLD_BY = 20_000;

/** The longest line whose fields are told apart: past it, it is not a table to look at. */
const MOST_FIELDS = 5000;

const MARKS = BRACKET_COLOURS.map((_, column) =>
	Decoration.mark({ class: `cm-column-${column}` }),
);

const decorate = (
	view: EditorView,
	asked: string | undefined,
): DecorationSet => {
	const builder = new RangeSetBuilder<Decoration>();
	const { doc } = view.state;
	const { from, to } = view.viewport;
	// a quote opened before what is in sight says what is in it, so it is read from the start
	const start = to > REACH ? doc.lineAt(from).from : 0;
	const separator = asked ?? findSeparator(doc.sliceString(0, TOLD_BY));
	const { ends, lines, starts } = readSource(
		doc.sliceString(start, to),
		separator,
	);
	let drawn = 0;

	for (let line = 0; line < lines.length - 1; line += 1) {
		if (start + ends[lines[line + 1] - 1] < from) continue;

		for (let field = lines[line]; field < lines[line + 1]; field += 1) {
			if (starts[field] === ends[field]) continue;

			drawn += 1;
			if (drawn > MOST_FIELDS) return builder.finish();

			builder.add(
				start + starts[field],
				start + ends[field],
				MARKS[(field - lines[line]) % MARKS.length],
			);
		}
	}

	return builder.finish();
};

const look = EditorView.baseTheme(
	Object.fromEntries(
		BRACKET_COLOURS.map((part, column) => [
			`.cm-column-${column}, .cm-column-${column} > span`,
			{ color: `var(--syntax-${part})` },
		]),
	),
);

/**
 * Gives each column of a CSV a colour.
 *
 * @param separator - what separates its fields; found in the text when not given
 *
 * @returns the extension
 */
export const rainbowColumns = (separator?: string): Extension => [
	ViewPlugin.fromClass(
		class {
			decorations: DecorationSet;

			constructor(view: EditorView) {
				this.decorations = decorate(view, separator);
			}

			update({ docChanged, view, viewportChanged }: ViewUpdate) {
				if (docChanged || viewportChanged)
					this.decorations = decorate(view, separator);
			}
		},
		{ decorations: (value) => value.decorations },
	),
	look,
];
