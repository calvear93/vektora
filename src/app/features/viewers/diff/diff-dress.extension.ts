import {
	type Extension,
	RangeSetBuilder,
	StateEffect,
	StateField,
	type Text,
} from '@codemirror/state';
import {
	BlockType,
	Decoration,
	type DecorationSet,
	EditorView,
	WidgetType,
} from '@codemirror/view';
import {
	type Bar,
	type Fold,
	type Gap,
	type Letters,
	type LineKind,
} from './diff-layout.model.ts';

/*
 * What is drawn over a text that is compared: its marked lines, the room for the lines
 * of the other, and what is folded away. All the lines are as tall, so that what is
 * across from another stays there with nothing to measure.
 */

/** The class of what each thing is; the styles are of who shows it. */
export interface DressClasses<Kind extends string = LineKind> {
	fold: string;
	/** Added to a fold of lines that were taken away. */
	foldRemoved?: string;
	gap: string;
	letters: string;
	line: Record<Kind, string>;
}

/** All that is drawn over a text, its lines being of some kinds. */
export interface DressOf<Kind extends string = LineKind> {
	/** What is over open lines that can be put away again. */
	bars?: readonly Bar[];
	folds: readonly Fold[];
	gaps: readonly Gap[];
	kinds: ReadonlyMap<number, Kind>;
	letters: readonly Letters[];
}

/** A widget with a height that is known before it is drawn. */
abstract class Tall extends WidgetType {
	abstract height: number;

	override get estimatedHeight() {
		return this.height;
	}

	override ignoreEvent() {
		return true;
	}
}

/** Room for lines that are only in the other text, or for something put over it. */
export class GapWidget extends Tall {
	constructor(
		readonly height: number,
		readonly className: string,
	) {
		super();
	}

	override eq(other: GapWidget) {
		return (
			this.height === other.height && this.className === other.className
		);
	}

	override toDOM() {
		const element = document.createElement('div');

		element.className = this.className;
		element.style.blockSize = `${this.height}px`;
		element.ariaHidden = 'true';

		return element;
	}
}

/**
 * What stands for lines that are put away: a press brings them back. Over lines that can
 * be put away again, it says so and does it.
 */
export class FoldWidget extends Tall {
	constructor(
		readonly height: number,
		readonly id: number,
		readonly label: string,
		readonly className: string,
		readonly onOpen: (id: number) => void,
		/** Whether its lines are on show; nothing when they stay once they are. */
		readonly isOpen?: boolean,
	) {
		super();
	}

	override eq(other: FoldWidget) {
		return (
			this.id === other.id &&
			this.label === other.label &&
			this.height === other.height &&
			this.isOpen === other.isOpen
		);
	}

	override toDOM() {
		const button = document.createElement('button');

		button.className = this.className;
		button.style.blockSize = `${this.height}px`;
		button.textContent = this.label;
		button.type = 'button';
		if (this.isOpen !== undefined)
			button.ariaExpanded = String(this.isOpen);
		button.addEventListener('click', () => this.onOpen(this.id));

		return button;
	}
}

/** Something drawn before a line, or after the last one. */
export interface Placed {
	at: number;
	widget: Tall;
}

const setDress = StateEffect.define<DecorationSet>();

/** Holds what is drawn; between two dresses it moves with the text. */
const dressField = StateField.define<DecorationSet>({
	create: () => Decoration.none,
	provide: (field) => EditorView.decorations.from(field),
	update: (dress, transaction) => {
		for (const effect of transaction.effects)
			if (effect.is(setDress)) return effect.value;

		return dress.map(transaction.changes);
	},
});

/** What an editor needs to be dressed. */
export const dressable: Extension = dressField;

export interface DressOptions<Kind extends string = LineKind> {
	classes: DressClasses<Kind>;
	/** How tall what stands for the folded lines is. */
	foldHeight: number;
	lineHeight: number;
	foldLabel: (lines: number, kind?: 'removed') => string;
	onOpen: (id: number) => void;
	/** Other things drawn between the lines, in order. */
	placed?: readonly Placed[];
}

const build = <Kind extends string>(
	doc: Text,
	dress: DressOf<Kind>,
	{
		classes,
		foldHeight,
		foldLabel,
		lineHeight,
		onOpen,
		placed = [],
	}: DressOptions<Kind>,
) => {
	const builder = new RangeSetBuilder<Decoration>();
	const count = doc.lines;
	const between = new Map<number, Tall[]>();
	const put = (at: number, widget: Tall) =>
		between.set(at, [...(between.get(at) ?? []), widget]);
	const away = `${classes.fold} ${classes.foldRemoved ?? ''}`;
	const folds = new Map(dress.folds.map((fold) => [fold.from, fold]));
	const letters = Map.groupBy(dress.letters, ({ line }) => line);

	for (const { at, widget } of placed) put(at, widget);
	for (const { at, lines } of dress.gaps)
		put(at, new GapWidget(lines * lineHeight, classes.gap));
	for (const { at, id, lines } of dress.bars ?? [])
		put(
			at,
			new FoldWidget(
				foldHeight,
				id,
				foldLabel(lines, 'removed'),
				away,
				onOpen,
				true,
			),
		);

	// only the lines with something on them are gone through
	const lines = new Set([
		...between.keys(),
		...folds.keys(),
		...letters.keys(),
		...dress.kinds.keys(),
	]);

	for (const at of [...lines].toSorted((one, other) => one - other)) {
		const isPast = at >= count;
		const line = doc.line(Math.min(at, count - 1) + 1);
		const place = isPast ? line.to : line.from;

		for (const widget of between.get(at) ?? [])
			builder.add(
				place,
				place,
				Decoration.widget({
					block: true,
					side: isPast ? 1 : -2,
					widget,
				}),
			);
		if (isPast) continue;

		const fold = folds.get(at);

		if (fold) {
			builder.add(
				line.from,
				doc.line(Math.min(fold.to, count)).to,
				Decoration.replace({
					block: true,
					widget: new FoldWidget(
						foldHeight,
						fold.id,
						foldLabel(fold.to - fold.from, fold.kind),
						fold.kind ? away : classes.fold,
						onOpen,
						// only these can be put away again: they say whether they are
						fold.kind === undefined ? undefined : false,
					),
				}),
			);
			continue;
		}

		const kind = dress.kinds.get(at);

		if (kind)
			builder.add(
				line.from,
				line.from,
				Decoration.line({ class: classes.line[kind] }),
			);
		for (const { from, to } of letters.get(at) ?? [])
			if (to <= line.length)
				builder.add(
					line.from + from,
					line.from + to,
					Decoration.mark({ class: classes.letters }),
				);
	}

	return builder.finish();
};

/**
 * Draws a dress over the text of an editor, in place of the one it had.
 *
 * @param view - the editor
 * @param dress - what to draw
 * @param options - how
 */
export const putDress = <Kind extends string>(
	view: EditorView,
	dress: DressOf<Kind>,
	options: DressOptions<Kind>,
) =>
	view.dispatch({
		effects: setDress.of(build(view.state.doc, dress, options)),
	});

/** What is drawn of a line, or of the fold it is in, without what is put around it. */
const partAt = (view: EditorView, line: number) => {
	const { from } = view.state.doc.line(line + 1);
	const block = view.lineBlockAt(from);

	return (
		(Array.isArray(block.type) ? block.type : [block]).find(
			(part) =>
				part.from <= from &&
				part.to >= from &&
				(part.type === BlockType.Text ||
					part.type === BlockType.WidgetRange),
		) ?? block
	);
};

/**
 * How far down the text of a line starts, whatever was put before it.
 *
 * @param view - the editor
 * @param line - the line, from 0; past the last one, where the text ends
 *
 * @returns the distance from the top of the text
 */
export const lineTop = (view: EditorView, line: number) =>
	line >= view.state.doc.lines ? view.contentHeight : partAt(view, line).top;

/**
 * How far down a line ends, or the fold it is in.
 *
 * @param view - the editor
 * @param line - the line, from 0
 *
 * @returns the distance from the top of the text
 */
export const lineBottom = (view: EditorView, line: number) =>
	partAt(view, line).bottom;
