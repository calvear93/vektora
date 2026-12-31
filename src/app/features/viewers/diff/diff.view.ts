import { appKeys } from '../../shortcuts/app-keys.extension.ts';
import { Compartment, type Extension, Prec } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { type Diff } from '../../diff-engine/diff.model.ts';
import {
	blameAuthors,
	type BlameOptions,
	setBlame,
} from '../code/blame.extension.ts';
import { type TextBlame } from '../code/blame.model.ts';
import {
	type CompareEditor,
	createCompareEditor,
	fromOutside,
	scrollTogether,
} from './compare-editor.ts';
import {
	type DressClasses,
	FoldWidget,
	GapWidget,
	lineBottom,
	lineTop,
	type Placed,
	putDress,
} from './diff-dress.extension.ts';
import {
	FOLD_LINES,
	type Gone,
	goneHeight,
	splitLayout,
	unifiedLayout,
} from './diff-layout.model.ts';
import {
	colourText,
	type GoneClasses,
	GoneWidget,
	type NoteOptions,
	type NoteShown,
	NoteWidget,
} from './diff-widgets.ts';

export type DiffMode = 'split' | 'unified';
export type DiffSide = 'a' | 'b';

/** Lines a person chose in one of the two texts, from 0, both counted. */
export interface ChosenLines {
	from: number;
	side: DiffSide;
	to: number;
}

/** Something written about some lines. */
export interface DiffNote extends ChosenLines, NoteShown {}

/** Where a part that changed is drawn, from the top of the text, in pixels. */
export interface BlockPlace {
	index: number;
	/** Its lines in the text before; as tall as nothing when it has none there. */
	a: readonly [top: number, bottom: number];
	b: readonly [top: number, bottom: number];
	kind: 'added' | 'changed' | 'removed';
}

/** How a comparison is laid out on the page. */
export interface DiffPlaces {
	blocks: BlockPlace[];
	height: number;
}

export interface DiffShown {
	/** What changed, already worked out. */
	diff: Diff;
	/** Whether the lines that are the same are folded. */
	hasFolds: boolean;
	notes: readonly DiffNote[];
	/** Whether the lines that were taken away are folded too. */
	foldsRemoved?: boolean;
}

export interface DiffViewOptions {
	classes: DressClasses & {
		gone: GoneClasses;
		note: NoteOptions['classes'];
	};
	/** Where each text goes; nothing for the text before when they are shown as one. */
	hosts: { a: Element | null; b: Element };
	labels: {
		after: string;
		before: string;
		editNote: string;
		removeNote: string;
		folded: (lines: number, kind?: 'removed') => string;
	};
	mode: DiffMode;
	path: string;
	texts: { a: string; b: string };
	isEditable?: boolean;
	/** Called with the lines that are chosen, and how far down their end is. */
	onChoose: (lines: (ChosenLines & { bottom: number }) | null) => void;
	/** Called with the text after, when the person changes it. */
	onEdit: (text: string) => void;
	onEditNote: (id: string) => void;
	onPlaces: (places: DiffPlaces) => void;
	onRemoveNote: (id: string) => void;
	onSave: () => void;
	onScroll: (top: number) => void;
}

/** What is left above a change that is gone to, as a part of what is in sight. */
const LEAD = 0.25;

/** The line across from another: where what is put under one leaves room in the other. */
const acrossFrom = ({ blocks }: Diff, side: DiffSide, line: number) => {
	let shift = 0;
	const [own, other] =
		side === 'a'
			? (['fromA', 'fromB'] as const)
			: (['fromB', 'fromA'] as const);
	const [ownTo, otherTo] =
		side === 'a' ? (['toA', 'toB'] as const) : (['toB', 'toA'] as const);
	const otherSide = side === 'a' ? 'b' : 'a';

	for (const block of blocks) {
		if (line < block[own]) break;
		if (line < block[ownTo]) {
			const last = block.rows
				.slice(0, block.rows.findIndex((row) => row[side] === line) + 1)
				.findLast((row) => row[otherSide] !== undefined);

			return last?.[otherSide] ?? block[other] - 1;
		}
		shift = block[otherTo] - block[ownTo];
	}

	return line + shift;
};

/**
 * Two texts on the page, one beside the other or as one, and what differs drawn over
 * them. It knows nothing of git: who has it says what can be done with each part.
 */
export class DiffView {
	private readonly a?: CompareEditor;
	private readonly b: CompareEditor;
	private readonly authors = new Compartment();
	private readonly opened = new Set<number>();
	/** The lines that went, as they are drawn in one text. */
	private gone: readonly Gone[] = [];
	private shown?: DiffShown;
	private lineHeight = 0;
	private readonly stop: () => void;

	constructor(private readonly options: DiffViewOptions) {
		const { hosts, isEditable, labels, path, texts } = options;
		const shared = (side: DiffSide): Extension => [
			EditorView.updateListener.of((update) => {
				// a new font or a new zoom: what is drawn is as tall as its lines
				if (
					update.geometryChanged &&
					update.view.defaultLineHeight !== this.lineHeight
				)
					queueMicrotask(() => this.draw());
				if (update.selectionSet) this.tellChosen(side, update.view);
			}),
		];

		if (hosts.a)
			this.a = createCompareEditor({
				extensions: shared('a'),
				label: labels.before,
				parent: hosts.a,
				path,
				text: texts.a,
			});
		this.b = createCompareEditor({
			isEditable,
			label: labels.after,
			parent: hosts.b,
			path,
			text: texts.b,
			// the lines that went are coloured with the grammar of the text
			onColoured: () => {
				if (!this.a) this.draw();
			},
			extensions: [
				this.authors.of([]),
				shared('b'),
				appKeys(),
				Prec.high(
					keymap.of([
						{
							key: 'Mod-s',
							preventDefault: true,
							run: () => {
								options.onSave();

								return true;
							},
						},
					]),
				),
				EditorView.updateListener.of((update) => {
					if (
						update.docChanged &&
						!update.transactions.some((transaction) =>
							transaction.annotation(fromOutside),
						)
					)
						options.onEdit(update.state.doc.toString());
				}),
			],
		});
		this.stop = scrollTogether(this.views(), options.onScroll);
	}

	/** Takes everything off the page. */
	destroy() {
		this.stop();
		this.a?.destroy();
		this.b.destroy();
	}
	/** The editors there are. */
	views() {
		return [...(this.a ? [this.a.view] : []), this.b.view];
	}
	/**
	 * Puts other texts in the editors.
	 *
	 * @param a - the text before
	 * @param b - the text after; nothing to leave the one there is
	 */
	setTexts(a: string, b: string | null) {
		this.a?.setText(a);
		if (b !== null) this.b.setText(b);
	}
	/**
	 * Says beside the text after who wrote each line.
	 *
	 * @param options - what is said, and where the card goes; none to say nothing
	 */
	showAuthors(options: BlameOptions | null) {
		this.b.view.dispatch({
			effects: this.authors.reconfigure(
				options
					? blameAuthors(options, {
							hasColumn: true,
							isInLine: false,
						})
					: [],
			),
		});
	}
	/**
	 * Tells who wrote the text after.
	 *
	 * @param blame - who wrote it; `null` while it is not known
	 */
	setBlame(blame: TextBlame | null) {
		this.b.view.dispatch({ effects: setBlame.of(blame) });
	}
	/**
	 * Lets the text after be typed in, or not.
	 *
	 * @param isEditable - whether it can
	 */
	setEditable(isEditable: boolean) {
		this.b.setEditable(isEditable);
	}
	/**
	 * Draws what differs. The texts have to be those that were compared.
	 *
	 * @param shown - what differs, and what is written about it
	 */
	show(shown: DiffShown) {
		this.shown = shown;
		this.draw();
	}
	/** Folds again all that was opened. */
	foldAll() {
		this.opened.clear();
		this.draw();
	}
	/**
	 * Brings a place in sight, with some of what is above it.
	 *
	 * @param top - how far down it is
	 * @param isSmooth - whether it is gone to little by little
	 */
	scrollTo(top: number, isSmooth = false) {
		const { scrollDOM } = this.b.view;

		scrollDOM.scrollTo({
			behavior: isSmooth ? 'smooth' : 'auto',
			top: Math.max(0, top - scrollDOM.clientHeight * LEAD),
		});
	}
	/** Lets go of the lines that were chosen: something was done with them. */
	letGo() {
		for (const view of this.views())
			view.dispatch({
				selection: { anchor: view.state.selection.main.head },
			});
	}
	/** Gives the text after the keyboard. */
	focus() {
		this.b.view.focus();
	}
	private tellChosen(side: DiffSide, view: EditorView) {
		const { doc, selection } = view.state;
		const { empty, from, to } = selection.main;

		if (empty) return this.options.onChoose(null);

		const first = doc.lineAt(from).number;
		const last = doc.lineAt(to);
		// a selection that ends where a line starts does not have that line
		const isShort = last.from === to && last.number > first;
		const line = last.number - 1 - (isShort ? 1 : 0);

		this.options.onChoose({
			bottom: lineTop(view, line) + this.lineHeight,
			from: first - 1,
			side,
			to: line,
		});
	}
	/** What is written about the lines of a text, and the room for it in the other. */
	private placeNotes(diff: Diff) {
		const placed: Record<DiffSide, Placed[]> = { a: [], b: [] };
		const { classes, labels, onEditNote, onRemoveNote } = this.options;

		for (const note of this.shown?.notes ?? []) {
			const height = note.lines * this.lineHeight;
			const isAlone = !this.a;
			// as one text, what is about a line that went is under what is there now
			const side = isAlone ? 'b' : note.side;
			const line =
				isAlone && note.side === 'a'
					? acrossFrom(diff, 'a', note.to)
					: note.to;

			placed[side].push({
				at: line + 1,
				widget: new NoteWidget(height, note, {
					classes: classes.note,
					labels: {
						edit: labels.editNote,
						remove: labels.removeNote,
					},
					onEdit: onEditNote,
					onRemove: onRemoveNote,
				}),
			});
			if (!isAlone)
				placed[side === 'a' ? 'b' : 'a'].push({
					at: acrossFrom(diff, side, line) + 1,
					widget: new GapWidget(height, classes.gap),
				});
		}

		return placed;
	}
	private draw() {
		const { shown } = this;
		const { classes, labels } = this.options;

		if (!shown) return;

		const { diff } = shown;
		const { view } = this.b;

		// typed in since: what comes after is what is drawn
		if (view.state.doc.lines !== diff.b.texts.length) return;

		this.lineHeight = view.defaultLineHeight;

		const layout = {
			foldsRemoved: shown.foldsRemoved,
			hasFolds: shown.hasFolds,
			isOpen: (id: number) => this.opened.has(id),
			noted: shown.notes
				.filter(({ side }) => side === 'a')
				.map(({ to }) => to),
		};
		const notes = this.placeNotes(diff);
		const dress = {
			classes,
			foldHeight: this.lineHeight * FOLD_LINES,
			foldLabel: labels.folded,
			lineHeight: this.lineHeight,
			onOpen: (id: number) => {
				if (!this.opened.delete(id)) this.opened.add(id);
				this.draw();
			},
		};

		if (this.a) {
			const { a, b } = splitLayout(diff, layout);

			if (this.a.view.state.doc.lines !== diff.a.texts.length) return;

			putDress(this.a.view, a, { ...dress, placed: notes.a });
			putDress(view, b, { ...dress, placed: notes.b });
		} else {
			const { a, b, gone } = unifiedLayout(diff, layout);

			this.gone = gone;

			const starts = [0];

			for (const line of diff.a.texts)
				starts.push(starts.at(-1)! + line.length + 1);

			const text = {
				kinds: a.kinds,
				letters: a.letters,
				lines: diff.a.texts,
				pieces:
					gone.length > 0
						? colourText(view.state, diff.a.texts.join('\n'))
						: [],
				starts,
			};

			putDress(view, b, {
				...dress,
				placed: [
					...notes.b,
					...gone.flatMap(({ at, from, isAway, to }) => [
						...(isAway === undefined
							? []
							: [
									{
										at,
										widget: new FoldWidget(
											dress.foldHeight,
											from,
											labels.folded(to - from, 'removed'),
											`${classes.fold} ${classes.foldRemoved}`,
											dress.onOpen,
											!isAway,
										),
									},
								]),
						...(isAway
							? []
							: [
									{
										at,
										widget: new GoneWidget(
											(to - from) * this.lineHeight,
											from,
											to,
											text,
											classes.gone,
										),
									},
								]),
					]),
				],
			});
		}
		this.options.onPlaces(this.placesOf(diff));
		this.options.onScroll(view.scrollDOM.scrollTop);
	}
	private placesOf({ blocks }: Diff): DiffPlaces {
		const { lineHeight } = this;
		const ends = (view: EditorView, from: number, to: number) =>
			[
				lineTop(view, from),
				to > from ? lineBottom(view, to - 1) : -1,
			] as const;

		return {
			height: this.b.view.contentHeight,
			blocks: blocks.flatMap((block, index) => {
				const { fromA, fromB, isQuiet, toA, toB } = block;

				if (isQuiet) return [];

				const gone =
					this.gone
						.filter(({ from }) => from >= fromA && from < toA)
						.reduce((sum, lines) => sum + goneHeight(lines), 0) *
					lineHeight;
				const [topB, bottomB] = ends(this.b.view, fromB, toB);
				const [topA, bottomA] = this.a
					? ends(this.a.view, fromA, toA)
					: [topB - gone, topB];
				// a side with nothing is told where the other starts
				const top = Math.min(
					toA > fromA ? topA : Infinity,
					toB > fromB ? topB : Infinity,
				);

				return [
					{
						a: toA > fromA ? [topA, bottomA] : [top, top],
						b: toB > fromB ? [topB, bottomB] : [top, top],
						index,
						kind:
							toA === fromA
								? 'added'
								: toB === fromB
									? 'removed'
									: 'changed',
					} as const,
				];
			}),
		};
	}
}
