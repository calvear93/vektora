import { syntaxTree } from '@codemirror/language';
import { type Extension, RangeSetBuilder } from '@codemirror/state';
import {
	Decoration,
	type DecorationSet,
	EditorView,
	ViewPlugin,
	type ViewUpdate,
} from '@codemirror/view';

/*
 * Brackets coloured by how deep they are, so the one that closes is told from the ones
 * around it at a glance. The colours are the ones the theme gives to code, in turn.
 */

/** The parts of code whose colours the levels take, in turn (syntax.module.css). */
export const BRACKET_COLOURS = [
	'keyword',
	'number',
	'string',
	'function',
	'type',
] as const;

/** How far into a text its brackets are followed: a longer one is left as it is. */
const REACH = 200_000;

const CLOSES: Readonly<Record<string, string>> = {
	')': '(',
	']': '[',
	'}': '{',
};
const OPENS = new Set(Object.values(CLOSES));

/** What a grammar calls the pieces whose brackets are text, and not of the code. */
const NOT_CODE = /character|comment|regexp|string|template/iu;

/** A bracket of the code: where it is, and how deep. */
export interface LevelledBracket {
	at: number;
	level: number;
}

/**
 * The brackets of a text with the level of each. One that closes has the level of the
 * one it closes; one that closes nothing has none, and is left out.
 *
 * @param text - the text, from its start
 * @param isCode - whether what is at an offset is code, and not a string or a comment
 *
 * @returns the brackets, in their order
 */
export const levelBrackets = (
	text: string,
	isCode: (at: number) => boolean,
): LevelledBracket[] => {
	const open: string[] = [];
	const found: LevelledBracket[] = [];

	for (let at = 0; at < text.length; at += 1) {
		const letter = text[at];

		if (OPENS.has(letter)) {
			if (!isCode(at)) continue;

			found.push({ at, level: open.length });
			open.push(letter);
		} else if (letter in CLOSES && open.at(-1) === CLOSES[letter]) {
			if (!isCode(at)) continue;

			open.pop();
			found.push({ at, level: open.length });
		}
	}

	return found;
};

const MARKS = BRACKET_COLOURS.map((_, level) =>
	Decoration.mark({ class: `cm-rainbow-${level}` }),
);

/** The stretches of a text that are not code, in their order, as the grammar reads it. */
const notCode = (view: EditorView, upTo: number) => {
	const ranges: Array<readonly [from: number, to: number]> = [];

	syntaxTree(view.state).iterate({
		from: 0,
		to: upTo,
		enter: ({ from, name, to }) => {
			if (!NOT_CODE.test(name)) return undefined;

			ranges.push([from, to]);

			return false;
		},
	});

	return ranges;
};

const decorate = (view: EditorView): DecorationSet => {
	const builder = new RangeSetBuilder<Decoration>();
	const upTo = Math.min(view.viewport.to, REACH);
	const skipped = notCode(view, upTo);
	let next = 0;
	// the brackets come in their order, so what is not code is walked once
	const isCode = (at: number) => {
		while (next < skipped.length && skipped[next][1] <= at) next += 1;

		return next >= skipped.length || skipped[next][0] > at;
	};

	for (const { at, level } of levelBrackets(
		view.state.sliceDoc(0, upTo),
		isCode,
	))
		if (at >= view.viewport.from)
			builder.add(at, at + 1, MARKS[level % MARKS.length]);

	return builder.finish();
};

const plugin = ViewPlugin.fromClass(
	class {
		decorations: DecorationSet;

		constructor(view: EditorView) {
			this.decorations = decorate(view);
		}

		update(update: ViewUpdate) {
			if (
				update.docChanged ||
				update.viewportChanged ||
				syntaxTree(update.startState) !== syntaxTree(update.state)
			)
				this.decorations = decorate(update.view);
		}
	},
	{ decorations: (value) => value.decorations },
);

const look = EditorView.baseTheme(
	Object.fromEntries(
		BRACKET_COLOURS.map((part, level) => [
			// over the colour the grammar gives it, which is drawn inside
			`.cm-rainbow-${level}, .cm-rainbow-${level} > span`,
			{ color: `var(--syntax-${part})` },
		]),
	),
);

/** Colours each pair of brackets by how deep it is. */
export const rainbowBrackets: Extension = [plugin, look];
