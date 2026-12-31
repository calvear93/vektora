import { type Extension, RangeSetBuilder, type Text } from '@codemirror/state';
import {
	Decoration,
	type DecorationSet,
	EditorView,
	ViewPlugin,
	type ViewUpdate,
} from '@codemirror/view';

/*
 * A thin line at each level of indentation, so what is inside a block is seen down to
 * where it ends. The lines are drawn behind the text of each line, a level apart.
 */

/** How many lines are looked at to know what a file is indented with. */
const SAMPLE = 400;

/** How far an empty line looks for the ones around it. */
const NEAR = 200;

/** How many levels are drawn at most: deeper than this is not code. */
const DEEPEST = 40;

/**
 * How many columns the indentation of a line takes; nothing for a line with no text.
 *
 * @param line - the line
 * @param tabSize - how many columns a tab takes
 *
 * @returns the columns before its first letter
 */
export const indentOf = (line: string, tabSize: number) => {
	let columns = 0;

	for (const letter of line) {
		if (letter === '\t') columns += tabSize - (columns % tabSize);
		else if (letter === ' ') columns += 1;
		else return columns;
	}

	return undefined;
};

/**
 * How many columns a level of a text takes: a tab when it is indented with them, or
 * the fewest spaces any of its lines has.
 *
 * @param lines - its first lines
 * @param tabSize - how many columns a tab takes
 *
 * @returns the columns of a level
 */
export const indentStep = (lines: Iterable<string>, tabSize: number) => {
	let fewest = Number.POSITIVE_INFINITY;

	for (const line of lines) {
		if (line.startsWith('\t')) return tabSize;

		const columns = indentOf(line, tabSize) ?? 0;

		// one space is what a comment of several lines is aligned with
		if (columns > 1) fewest = Math.min(fewest, columns);
	}

	return Number.isFinite(fewest) ? fewest : tabSize;
};

/**
 * How many levels are drawn in each line. An empty line is in the block that goes on
 * through it: a level deeper than the shallower of the lines around it, or the same
 * when both are as deep. With nothing above or below, it draws none.
 *
 * @param indents - the columns of each line; nothing for an empty one
 * @param step - the columns of a level
 *
 * @returns the levels of each line
 */
export const guideLevels = (
	indents: ReadonlyArray<number | undefined>,
	step: number,
) => {
	const levelOf = (columns: number) =>
		Math.min(DEEPEST, Math.floor(columns / step));
	const below: Array<number | undefined> = [];
	let after: number | undefined;

	for (let index = indents.length - 1; index >= 0; index -= 1) {
		const columns = indents[index];

		if (columns !== undefined) after = levelOf(columns);
		below[index] = after;
	}

	let before: number | undefined;

	return indents.map((columns, index) => {
		const next = below[index];

		if (columns !== undefined) {
			before = levelOf(columns);

			return before;
		}

		if (before === undefined || next === undefined) return 0;

		return before === next ? before : Math.min(before, next) + 1;
	});
};

const marks = new Map<string, Decoration>();

/** What draws the levels of a line: the same for every line that has as many. */
const markOf = (levels: number, step: number) => {
	const key = `${levels}:${step}`;
	const known = marks.get(key);

	if (known) return known;

	const mark = Decoration.line({
		attributes: {
			style: `--indent-levels:${levels};--indent-step:${step}`,
		},
		class: 'cm-indent-guides',
	});

	marks.set(key, mark);

	return mark;
};

/** The first lines of a text. */
const firstLines = (doc: Text) => {
	const lines: string[] = [];

	for (let number = 1; number <= Math.min(doc.lines, SAMPLE); number += 1)
		lines.push(doc.line(number).text);

	return lines;
};

const decorate = (view: EditorView, step: number): DecorationSet => {
	const { doc, tabSize } = view.state;
	const builder = new RangeSetBuilder<Decoration>();
	// some lines around what is in sight, for its empty lines to look at
	const first = Math.max(1, doc.lineAt(view.viewport.from).number - NEAR);
	const last = Math.min(
		doc.lines,
		doc.lineAt(view.viewport.to).number + NEAR,
	);
	const indents: Array<number | undefined> = [];

	for (let number = first; number <= last; number += 1)
		indents.push(indentOf(doc.line(number).text, tabSize));

	for (const [index, levels] of guideLevels(indents, step).entries()) {
		const { from } = doc.line(first + index);

		if (
			levels > 0 &&
			from >= view.viewport.from &&
			from <= view.viewport.to
		)
			builder.add(from, from, markOf(levels, step));
	}

	return builder.finish();
};

const plugin = ViewPlugin.fromClass(
	class {
		decorations: DecorationSet;
		step: number;

		constructor(view: EditorView) {
			this.step = indentStep(
				firstLines(view.state.doc),
				view.state.tabSize,
			);
			this.decorations = decorate(view, this.step);
		}

		update(update: ViewUpdate) {
			const isResized =
				update.startState.tabSize !== update.state.tabSize;

			if (!update.docChanged && !update.viewportChanged && !isResized)
				return;

			if (update.docChanged || isResized)
				this.step = indentStep(
					firstLines(update.state.doc),
					update.state.tabSize,
				);

			this.decorations = decorate(update.view, this.step);
		}
	},
	{ decorations: (value) => value.decorations },
);

const look = EditorView.baseTheme({
	'.cm-indent-guides': {
		// a line a level apart, as many times as the line has levels
		backgroundImage:
			'repeating-linear-gradient(to right, color-mix(in srgb, var(--ui-color-foreground) 16%, transparent) 0 1px, transparent 1px calc(var(--indent-step) * (1ch + var(--code-spacing, 0px))))',
		// where the text of a line begins (code.theme.ts)
		backgroundPosition: '8px 0',
		backgroundRepeat: 'no-repeat',
		backgroundSize:
			'calc(var(--indent-levels) * var(--indent-step) * (1ch + var(--code-spacing, 0px))) 100%',
	},
});

/** Draws a line at each level of indentation. */
export const indentGuides: Extension = [plugin, look];
