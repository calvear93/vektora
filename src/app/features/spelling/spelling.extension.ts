import { syntaxTree } from '@codemirror/language';
import {
	type EditorState,
	type Extension,
	Prec,
	StateEffect,
} from '@codemirror/state';
import {
	Decoration,
	type DecorationSet,
	EditorView,
	keymap,
	ViewPlugin,
	type ViewUpdate,
} from '@codemirror/view';
import { isWrong, learnWords, suggestionsOf } from './speller.ts';
import { MOST_TEXT, plainWord, type Word, wordsIn } from './spelling.model.ts';
import { type Spelling } from './spelling.store.ts';

/*
 * Marks the words that are wrong in an editor: in the whole of a text that is prose, and
 * only in the comments and the texts of code. Only what is in sight is looked at.
 */

/** How long the writing rests before new words are looked at, in milliseconds. */
const REST = 250;

const SAID = /comment|string/iu;

/** What is inside of a text of the code, and is code; and what of prose is not prose. */
const CODE_IN_TEXT = /escape|interpolation/iu;
const CODE_IN_PROSE =
	/^(?:autolink|codeblock|codeinfo|codetext|fencedcode|htmlblock|htmltag|inlinecode|linklabel|linkreference|url)$|frontmatter/iu;

/** Something new is known of the words: they are looked at again. */
const learned = StateEffect.define();

interface Part {
	from: number;
	to: number;
}

/** What is left of a part without some others. */
const without = ({ from, to }: Part, holes: readonly Part[]): Part[] => {
	const left: Part[] = [];
	let at = from;

	for (const hole of holes) {
		if (hole.from > at) left.push({ from: at, to: hole.from });

		at = Math.max(at, hole.to);
	}
	if (at < to) left.push({ from: at, to });

	return left;
};

/**
 * What of a text is written to be read.
 *
 * @param state - the text, with its grammar
 * @param isCode - whether it is code
 * @param part - from where to where
 *
 * @returns its parts, in order
 */
export const saidIn = (
	state: EditorState,
	isCode: boolean,
	{ from, to }: Part,
): Part[] => {
	const said: Part[] = [];
	const holes: Part[] = [];

	syntaxTree(state).iterate({
		from,
		to,
		enter: ({ from: start, name, to: end }) => {
			const here = { from: Math.max(start, from), to: Math.min(end, to) };

			if (isCode) {
				if (CODE_IN_TEXT.test(name)) {
					holes.push(here);

					return false;
				}
				if (SAID.test(name) && (said.at(-1)?.to ?? -1) < here.to)
					said.push(here);
			} else if (CODE_IN_PROSE.test(name)) {
				holes.push(here);

				return false;
			}

			return undefined;
		},
	});

	return (isCode ? said : [{ from, to }]).flatMap((one) =>
		without(
			one,
			holes.filter((hole) => hole.to > one.from && hole.from < one.to),
		),
	);
};

const mark = Decoration.mark({ class: 'cm-misspelled' });

const look = EditorView.baseTheme({
	'.cm-misspelled': {
		textDecoration:
			'underline wavy color-mix(in srgb, var(--ui-color-danger-text) 70%, transparent) 1px',
		textDecorationSkipInk: 'none',
		textUnderlineOffset: '3px',
	},
});

/** The words on the lines in sight. */
const seenWords = (view: EditorView, isCode: boolean) =>
	view.visibleRanges.flatMap(({ from, to }) => {
		// a word cut by the edge of what is in sight is another word
		const start = Math.max(view.state.doc.lineAt(from).from, from - 200);
		const end = Math.min(
			view.state.doc.lineAt(to).to,
			to + 200,
			start + MOST_TEXT,
		);

		return saidIn(view.state, isCode, { from: start, to: end }).flatMap(
			(part) =>
				wordsIn(view.state.sliceDoc(part.from, part.to), part.from),
		);
	});

const pluginOf = ({ languages, right }: Spelling, isCode: boolean) =>
	ViewPlugin.fromClass(
		class {
			decorations: DecorationSet = Decoration.none;
			isOver = false;
			timer: ReturnType<typeof setTimeout> | undefined;
			view: EditorView;
			words: Word[] = [];

			constructor(view: EditorView) {
				this.view = view;
				this.read(false);
			}

			destroy() {
				this.isOver = true;
				clearTimeout(this.timer);
			}

			read(isTyping: boolean) {
				const { empty, head } = this.view.state.selection.main;
				const words = seenWords(this.view, isCode).filter(
					({ word }) => !right.has(plainWord(word)),
				);

				this.words = words.filter(
					({ from, to, word }) =>
						isWrong(word, languages) === true &&
						// the word that is being written is not wrong yet
						!(isTyping && empty && head > from && head <= to),
				);
				this.decorations = Decoration.set(
					this.words.map(({ from, to }) => mark.range(from, to)),
					true,
				);

				const isNew = words.some(
					({ word }) => isWrong(word, languages) === undefined,
				);

				clearTimeout(this.timer);
				if (!isNew && !isTyping) return;

				this.timer = setTimeout(
					async () => {
						await learnWords(
							words.map(({ word }) => word),
							languages,
						);

						// a word that rested is looked at too, new or not
						if (!this.isOver)
							this.view.dispatch({ effects: learned.of(null) });
					},
					REST * (isTyping ? 3 : 1),
				);
			}

			update(update: ViewUpdate) {
				const isLearned = update.transactions.some((transaction) =>
					transaction.effects.some((effect) => effect.is(learned)),
				);
				// it is written: what was found moves with the text until it rests
				if (
					update.docChanged ||
					isLearned ||
					update.viewportChanged ||
					syntaxTree(update.startState) !== syntaxTree(update.state)
				)
					this.read(
						update.docChanged &&
							update.transactions.some((transaction) =>
								transaction.isUserEvent('input.type'),
							),
					);
			}
		},
		{ decorations: (value) => value.decorations },
	);

const kept = new WeakMap<EditorView, { words: () => readonly Word[] }>();

/**
 * The word that is wrong at a place.
 *
 * @param view - the editor
 * @param at - the place
 *
 * @returns the word; nothing when it is right, or nothing is checked there
 */
export const wrongAt = (view: EditorView, at: number) =>
	kept
		.get(view)
		?.words()
		.find(({ from, to }) => at >= from && at <= to);

/** The one at the cursor, or the next one from it; the first after the last. */
export const nextWrong = (view: EditorView) => {
	const words = kept.get(view)?.words() ?? [];
	const { head } = view.state.selection.main;

	return words.find(({ to }) => to >= head) ?? words[0];
};

export interface SpellingOptions {
	/** Whether it is code: only what it says in words is checked. */
	isCode: boolean;
	spelling: Spelling;
	/** Offers what a word may be, under it. */
	onOffer: (view: EditorView, word: Word) => void;
}

/**
 * Marks the words of an editor that are wrong, and offers others with `Ctrl+.`.
 *
 * @param options - how they are checked
 *
 * @returns the extension
 */
export const spellingMarks = ({
	isCode,
	onOffer,
	spelling,
}: SpellingOptions): Extension => {
	const plugin = pluginOf(spelling, isCode);
	const ask = (event: MouseEvent, view: EditorView) => {
		if (!(event.target as Element).closest?.('.cm-misspelled')) return;

		const at = view.posAtCoords({ x: event.clientX, y: event.clientY });
		const word = at === null ? undefined : wrongAt(view, at);

		// a menu cannot wait: it is known by the time it opens
		if (word) void suggestionsOf(word.word, spelling.languages);
	};

	return [
		plugin,
		look,
		ViewPlugin.define((view) => {
			const own = { words: () => view.plugin(plugin)?.words ?? [] };

			kept.set(view, own);

			return {
				destroy: () => {
					if (kept.get(view) === own) kept.delete(view);
				},
			};
		}),
		EditorView.domEventHandlers({
			mousedown: (event, view) => {
				ask(event, view);

				return false;
			},
			mouseover: (event, view) => {
				ask(event, view);

				return false;
			},
		}),
		Prec.highest(
			keymap.of([
				{
					key: 'Mod-.',
					run: (view) => {
						const word = nextWrong(view);

						if (!word) return false;

						view.dispatch({
							scrollIntoView: true,
							selection: { anchor: word.from, head: word.to },
						});
						onOffer(view, word);

						return true;
					},
				},
			]),
		),
	];
};
