import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import {
	type EditorState,
	type Extension,
	type Range,
} from '@codemirror/state';
import {
	Decoration,
	type DecorationSet,
	EditorView,
	ViewPlugin,
	type ViewUpdate,
} from '@codemirror/view';

/*
 * The words a person leaves in the comments to come back to: TODO, FIXME. They are looked
 * for only in what the grammar says is a comment.
 */

const COMMENT = /comment/iu;

/** How a line of a comment ends, when it ends the comment. */
const ENDS = /(?:\*\/|-->|\*\)|#\})$/u;

/** How long a file may be read whole for, in milliseconds. */
const READ_FOR = 300;

/** What each of the usual words asks for; another one is only told apart. */
const TONES: Readonly<Record<string, string>> = {
	bug: 'danger',
	fixme: 'danger',
	hack: 'warning',
	info: 'info',
	note: 'info',
	todo: 'warning',
	xxx: 'danger',
};

/** A word left in a comment. */
export interface Anchor {
	from: number;
	/** Its line, from 1. */
	line: number;
	/** What is said after it, in its line. */
	said: string;
	word: string;
}

const patternOf = (words: readonly string[]) => {
	const known = words
		.map((word) => word.trim())
		.filter(Boolean)
		// the longest first: `TODO!` is not a `TODO`
		.toSorted((one, other) => other.length - one.length)
		.map((word) =>
			word.replaceAll(/[$()*+\-./?[\\\]^{|}]/gu, String.raw`\$&`),
		);

	return known.length > 0
		? new RegExp(
				String.raw`(?<![\p{L}\d_])(?:${known.join('|')})(?![\p{L}\d_])`,
				'gu',
			)
		: undefined;
};

/**
 * The words left in the comments of a part of a text.
 *
 * @param state - the text, with its grammar
 * @param words - the words, as they are written
 * @param part - from where to where; all of it when not given
 *
 * @returns the words, in their order
 */
export const anchorsIn = (
	state: EditorState,
	words: readonly string[],
	part?: { from: number; to: number },
): Anchor[] => {
	const pattern = patternOf(words);

	if (!pattern) return [];

	const { from, to } = part ?? { from: 0, to: state.doc.length };
	const tree =
		(part ? null : ensureSyntaxTree(state, to, READ_FOR)) ??
		syntaxTree(state);
	const found: Anchor[] = [];

	tree.iterate({
		from,
		to,
		enter: (node) => {
			if (!COMMENT.test(node.name)) return undefined;

			const start = Math.max(node.from, from);

			for (const { 0: word, index } of state
				.sliceDoc(start, Math.min(node.to, to))
				.matchAll(pattern)) {
				const at = start + index;
				const line = state.doc.lineAt(at);

				found.push({
					from: at,
					line: line.number,
					word,
					said: line.text
						.slice(at + word.length - line.from)
						.trimEnd()
						.replace(ENDS, '')
						.replace(/^[\s\-:–—]+/u, '')
						.trim(),
				});
			}

			return false;
		},
	});

	return found;
};

const markOf = (word: string) =>
	Decoration.mark({
		class: `cm-anchor cm-anchor-${TONES[word.toLowerCase()] ?? 'other'}`,
	});

const toned = (tone: string) => ({
	backgroundColor: `color-mix(in srgb, var(${tone}) 18%, transparent)`,
	color: `var(${tone})`,
});

const look = EditorView.baseTheme({
	'.cm-anchor': { borderRadius: '3px', fontWeight: '600' },
	// over the colour the grammar gives a comment, which is drawn inside
	'.cm-anchor > span': { color: 'inherit' },
	'.cm-anchor-danger': toned('--ui-color-danger-text'),
	'.cm-anchor-info': toned('--ui-color-info-text'),
	'.cm-anchor-other': toned('--ui-color-link'),
	'.cm-anchor-warning': toned('--ui-color-warning-text'),
});

/**
 * Marks some words where a comment has them.
 *
 * @param words - the words
 *
 * @returns the extension
 */
export const anchors = (words: readonly string[]): Extension => {
	const decorate = (view: EditorView): DecorationSet => {
		const found: Array<Range<Decoration>> = [];

		for (const part of view.visibleRanges)
			for (const { from, word } of anchorsIn(view.state, words, part))
				found.push(markOf(word).range(from, from + word.length));

		return Decoration.set(found, true);
	};

	return [
		ViewPlugin.fromClass(
			class {
				decorations: DecorationSet;

				constructor(view: EditorView) {
					this.decorations = decorate(view);
				}

				update(update: ViewUpdate) {
					if (
						update.docChanged ||
						update.viewportChanged ||
						syntaxTree(update.startState) !==
							syntaxTree(update.state)
					)
						this.decorations = decorate(update.view);
				}
			},
			{ decorations: (value) => value.decorations },
		),
		look,
	];
};
