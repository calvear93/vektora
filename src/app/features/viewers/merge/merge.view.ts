import { history, invertedEffects, redo, undo } from '@codemirror/commands';
import {
	EditorState,
	type Extension,
	StateEffect,
	StateField,
	type Transaction,
} from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { changesBetween } from '../../diff-engine/changes.model.ts';
import { type Merge } from '../../diff-engine/merge.model.ts';
import {
	type CompareEditor,
	createCompareEditor,
	scrollTogether,
} from '../diff/compare-editor.ts';
import {
	type DressClasses,
	GapWidget,
	putDress,
} from '../diff/diff-dress.extension.ts';
import { type ChosenLines } from '../diff/diff.view.ts';
import {
	layoutMerge,
	type MergeDress,
	type MergeKind,
	type MergeLayout,
} from './merge-layout.model.ts';
import {
	partOf,
	regionAt,
	type Result,
	settle,
	type Settling,
} from './merge-result.model.ts';

export type MergeSide = 'ours' | 'theirs';

/** Lines chosen in one of the sides, from 0, both counted. */
export interface ChosenOfSide extends Pick<ChosenLines, 'from' | 'to'> {
	side: MergeSide;
}

export interface MergeShown {
	hasFolds: boolean;
	/** How many lines are left over a conflict for what is said of it. */
	headOf: (index: number, result: Result) => number;
}

/** Where all is, in pixels, and what is known of the result. */
export interface MergeNow {
	layout: MergeLayout;
	lineHeight: number;
	lines: string[];
	result: Result;
}

export interface MergeViewOptions {
	classes: DressClasses<MergeKind> & { head: string };
	/** Where the result goes. */
	host: Element;
	labels: {
		ours: string;
		result: string;
		theirs: string;
		folded: (lines: number) => string;
	};
	merge: Merge;
	path: string;
	/** What the result says to begin with. */
	start: { lines: readonly string[]; result: Result };
	onChoose: (lines: ChosenOfSide | null) => void;
	onNow: (now: MergeNow) => void;
	onScroll: (top: number) => void;
}

const FOLD_LINES = 1.25;

const LEAD = 0.2;

const setResult = StateEffect.define<Result>();

/** Where each region is once the person typed: it moves with the lines it starts at. */
const moved = (
	result: Result,
	{ changes, newDoc, startState }: Transaction,
) => {
	const { doc } = startState;

	return result.starts.map((start) => {
		if (start >= doc.lines) return newDoc.lines;

		const to = changes.mapPos(doc.line(start + 1).from, -1);
		const line = newDoc.lineAt(to);

		return line.from === to ? line.number - 1 : line.number;
	});
};

/** Keeps what is known of the result with its text, also when it is undone. */
const tracked = (merge: Merge, start: Result) => {
	const field = StateField.define<Result>({
		create: () => start,
		update: (result, transaction) => {
			let given: Result | undefined;

			// what is undone gives back each step; the last one is where it started
			for (const effect of transaction.effects)
				if (effect.is(setResult)) given = effect.value;
			if (given) return given;
			if (!transaction.docChanged) return result;

			const starts = moved(result, transaction);
			const decided = new Map(result.decided);

			transaction.changes.iterChangedRanges((_fromA, _toA, fromB) => {
				const index = regionAt(
					{ starts },
					transaction.newDoc.lineAt(fromB).number - 1,
				);

				if (merge.regions[index]?.kind === 'conflict')
					decided.set(index, 'manual');
			});

			return { decided, starts };
		},
	});

	return {
		field,
		extension: [
			field,
			history(),
			invertedEffects.of((transaction) =>
				transaction.docChanged ||
				transaction.effects.some((effect) => effect.is(setResult))
					? [setResult.of(transaction.startState.field(field))]
					: [],
			),
		] satisfies Extension,
	};
};

/**
 * The three texts of a merge on the page: what each side says, and between them the
 * result, which can be typed in. It knows nothing of git.
 */
export class MergeView {
	private readonly result: CompareEditor;
	private readonly sides: Partial<
		Record<MergeSide, CompareEditor | undefined>
	> = {};
	private readonly known: StateField<Result>;
	private readonly opened = new Set<number>();
	private stop: () => void = () => undefined;
	private lineHeight = 0;
	private shown?: MergeShown;
	private isWaiting = false;

	constructor(private readonly options: MergeViewOptions) {
		const { host, labels, merge, path, start } = options;
		const { extension, field } = tracked(merge, start.result);

		this.known = field;
		this.result = createCompareEditor({
			isEditable: true,
			label: labels.result,
			parent: host,
			path,
			text: start.lines.join('\n'),
			extensions: [
				extension,
				EditorView.updateListener.of((update) => {
					if (
						update.docChanged ||
						update.startState.field(field) !==
							update.state.field(field) ||
						(update.geometryChanged &&
							update.view.defaultLineHeight !== this.lineHeight)
					)
						this.later();
				}),
			],
		});
		this.setSides({ ours: null, theirs: null });
	}

	destroy() {
		this.shown = undefined;
		this.stop();
		for (const side of Object.values(this.sides)) side?.destroy();
		this.result.destroy();
	}
	/**
	 * Shows what each side says beside the result, or takes it away. The result stays as
	 * it is, with what can be undone in it.
	 *
	 * @param hosts - where each goes; nothing when there is no room for them
	 */
	setSides(hosts: Record<MergeSide, Element | null>) {
		const { labels, merge, onScroll, path } = this.options;

		this.stop();
		for (const side of ['ours', 'theirs'] as const) {
			const parent = hosts[side];

			this.sides[side]?.destroy();
			this.sides[side] = parent
				? createCompareEditor({
						label: labels[side],
						parent,
						path,
						text: merge[side].texts.join('\n'),
						extensions: EditorView.updateListener.of((update) => {
							if (update.selectionSet)
								this.tellChosen(side, update.state);
						}),
					})
				: undefined;
		}
		this.stop = scrollTogether(
			[this.sides.ours, this.sides.theirs, this.result].flatMap(
				(editor) => editor?.view ?? [],
			),
			onScroll,
		);
	}
	/**
	 * Draws what each part is.
	 *
	 * @param shown - what is folded, and what goes over each conflict
	 */
	show(shown: MergeShown) {
		this.shown = shown;
		this.draw();
	}
	/** The lines of the result, and what is known of them. */
	now() {
		const { state } = this.result.view;

		return {
			lines: state.doc.toString().split('\n'),
			result: state.field(this.known),
		};
	}
	/**
	 * Puts what was decided in the result, all in one step.
	 *
	 * @param settlings - what is decided
	 */
	settle(settlings: readonly Settling[]) {
		const { lines, result } = this.now();
		const next = settle(lines, result, settlings);

		this.result.view.dispatch({
			changes: changesBetween(lines.join('\n'), next.lines.join('\n')),
			effects: setResult.of(next.result),
			userEvent: 'input.settle',
		});
	}
	/** The lines a conflict has in the result now. */
	linesOf(index: number) {
		const { lines, result } = this.now();
		const { from, to } = partOf(result, lines.length, index);

		return lines.slice(from, to);
	}
	undo() {
		undo(this.result.view);
	}
	redo() {
		redo(this.result.view);
	}
	/**
	 * Goes to a place, with some of what is over it.
	 *
	 * @param top - how far down it is, in pixels
	 */
	scrollTo(top: number) {
		const { scrollDOM } = this.result.view;

		scrollDOM.scrollTo({
			top: Math.max(0, top - scrollDOM.clientHeight * LEAD),
		});
	}
	private tellChosen(side: MergeSide, { doc, selection }: EditorState) {
		const { empty, from, to } = selection.main;
		const first = doc.lineAt(from).number - 1;
		const last = doc.lineAt(to);

		this.options.onChoose(
			empty
				? null
				: {
						from: first,
						side,
						to: Math.max(
							first,
							last.number - 1 - (last.from === to ? 1 : 0),
						),
					},
		);
	}
	/** Draws once what is being done to the editor is over. */
	private later() {
		if (this.isWaiting) return;

		this.isWaiting = true;
		queueMicrotask(() => {
			this.isWaiting = false;
			this.draw();
		});
	}
	private draw() {
		const { shown } = this;
		const { classes, labels, merge, onNow, onScroll } = this.options;

		if (!shown) return;

		const { lines, result } = this.now();
		const hasSides = Boolean(this.sides.ours);

		this.lineHeight = this.result.view.defaultLineHeight;

		const layout = layoutMerge(merge, result, lines.length, {
			foldLines: FOLD_LINES,
			hasFolds: shown.hasFolds,
			hasSides,
			headOf: (index) => shown.headOf(index, result),
			isOpen: (id) => this.opened.has(id),
		});
		const put = (
			view: EditorView,
			{ folds, kinds, letters, rooms }: MergeDress,
		) =>
			putDress(
				view,
				{ folds, gaps: [], kinds, letters },
				{
					classes,
					foldHeight: this.lineHeight * FOLD_LINES,
					foldLabel: labels.folded,
					lineHeight: this.lineHeight,
					onOpen: (id) => {
						this.opened.add(id);
						this.draw();
					},
					placed: rooms.map(({ at, kind, lines: tall }) => ({
						at,
						widget: new GapWidget(
							tall * this.lineHeight,
							kind === 'head' ? classes.head : classes.gap,
						),
					})),
				},
			);

		if (this.sides.ours) put(this.sides.ours.view, layout.ours);
		if (this.sides.theirs) put(this.sides.theirs.view, layout.theirs);
		put(this.result.view, layout.result);
		onNow({ layout, lineHeight: this.lineHeight, lines, result });
		onScroll(this.result.view.scrollDOM.scrollTop);
	}
}
