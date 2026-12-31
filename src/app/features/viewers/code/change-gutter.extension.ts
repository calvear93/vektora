import { iconElement, type IconName } from '#libs/ui-core';
import {
	type EditorState,
	type Extension,
	Facet,
	RangeSetBuilder,
	StateEffect,
	StateField,
} from '@codemirror/state';
import {
	Decoration,
	type DecorationSet,
	EditorView,
	gutter,
	GutterMarker,
	keymap,
	showTooltip,
	WidgetType,
} from '@codemirror/view';
import { colourText, fillLine } from '../diff/diff-widgets.ts';
import {
	changeAt,
	isTooLong,
	lettersOf,
	type LineChange,
	lineChanges,
	stagedWith,
} from './change-gutter.model.ts';

/** What the marks and the box of a change say to the person. */
export interface ChangeLabels {
	close: string;
	/** Copies what the lines said before. */
	copy: string;
	kinds: Record<LineChange['kind'], string>;
	next: string;
	previous: string;
	revert: string;
	stage: string;
	/** How many lines it is, by its kind. */
	lines: (kind: LineChange['kind'], count: number) => string;
	/** Which change it is, of how many. */
	of: (place: number, count: number) => string;
}

const DEFAULT_LABELS: ChangeLabels = {
	close: 'Close',
	copy: 'Copy what it said',
	lines: (_kind, count) => `${count} lines`,
	kinds: { added: 'Added', changed: 'Changed', removed: 'Removed' },
	next: 'Next change',
	of: (place, count) => `${place} of ${count}`,
	previous: 'Previous change',
	revert: 'Revert',
	stage: 'Stage',
};

const labelsOf = Facet.define<ChangeLabels, ChangeLabels>({
	combine: (given) => given[0] ?? DEFAULT_LABELS,
});

/** Stages a text for the file of the editor; none where a change cannot be staged. */
const stagerOf = Facet.define<
	(staged: string) => void,
	((staged: string) => void) | null
>({
	combine: (given) => given[0] ?? null,
});

/**
 * Lets the changes of an editor be staged one by one, from their box.
 *
 * @param onStage - stages a text for the file; without it no change is staged from there
 *
 * @returns the extension
 */
export const stagedBy = (onStage?: (staged: string) => void): Extension =>
	onStage ? stagerOf.of(onStage) : [];

/**
 * Tells the editor what its file says in the repository; `null` for a file with no
 * changes to mark.
 */
export const setBase = StateEffect.define<string | null>();

/** Opens the box of a change, by its place among them; `null` closes it. */
export const openChange = StateEffect.define<number | null>();

/** Points out a change without opening it: the pointer is over its mark. */
const hoverChange = StateEffect.define<number | null>();

/** Goes from the change that is open to one after it, or before: round and round. */
const stepChange = StateEffect.define<number>();

interface Marks {
	base: string | null;
	/** The box of the change that is open: it takes room among the lines. */
	box: DecorationSet;
	changes: LineChange[];
	/** The change the pointer is over the mark of. */
	hovered: number | null;
	/** Whether the text is too long to be compared at every key. */
	isTooLong: boolean;
	/** The change whose box is open. */
	open: number | null;
}

/** Where the text of a change starts and ends, or the place lines were taken from. */
const rangeOf = (state: EditorState, { from, size }: LineChange) => {
	const { doc } = state;

	if (size === 0) {
		const at = from === 0 ? 0 : doc.line(Math.min(from, doc.lines)).to;

		return { from: at, to: at };
	}

	return {
		from: doc.line(from).from,
		to: doc.line(Math.min(from + size - 1, doc.lines)).to,
	};
};

/**
 * What puts a change back as the repository has it.
 *
 * @param state - the editor
 * @param change - the change
 *
 * @returns what to replace, and with what
 */
export const revertOf = (state: EditorState, change: LineChange) => {
	const { doc } = state;
	const { from, to } = rangeOf(state, change);
	const insert = change.before.join('\n');

	// lines that came back go after the line they were under, or before the first
	if (change.size === 0)
		return change.from === 0
			? { from, to, insert: `${insert}\n` }
			: { from, to, insert: `\n${insert}` };
	if (change.kind !== 'added') return { from, to, insert };
	// lines that are new go with the break that parted them from the rest
	if (to < doc.length) return { from, to: to + 1, insert: '' };

	return { from: Math.max(from - 1, 0), to, insert: '' };
};

/**
 * Draws the lines of a change as they were and as they are, with the colours of the text
 * and the letters that are another.
 *
 * @param state - the editor
 * @param before - the lines as they were
 * @param now - the lines as they are
 *
 * @returns the element
 */
const drawChange = (
	state: EditorState,
	before: readonly string[],
	now: readonly string[],
) => {
	const body = document.createElement('pre');
	const letters = lettersOf(before, now);

	for (const [side, lines] of [
		['before', before],
		['now', now],
	] as const) {
		const starts = [0];

		for (const line of lines) starts.push(starts.at(-1)! + line.length + 1);

		const text = {
			letters: letters[side],
			lines,
			pieces: colourText(state, lines.join('\n')),
			starts,
		};

		for (const index of lines.keys()) {
			const line = document.createElement('span');
			const sign = document.createElement('i');

			line.dataset.side = side;
			sign.textContent = side === 'now' ? '+' : '−';
			sign.setAttribute('aria-hidden', 'true');
			line.append(sign);
			fillLine(line, text, index, 'cm-changeLetters');
			line.append('\n');
			body.append(line);
		}
	}

	return body;
};

class ChangeBox extends WidgetType {
	constructor(
		private readonly change: LineChange,
		private readonly place: number,
		private readonly count: number,
		private readonly now: string[],
		/** What the repository has of the text: what a change is staged over. */
		private readonly base: string | null,
	) {
		super();
	}

	override eq(other: ChangeBox) {
		return (
			other.place === this.place &&
			other.count === this.count &&
			other.change.kind === this.change.kind &&
			other.now.join('\n') === this.now.join('\n') &&
			other.change.before.join('\n') === this.change.before.join('\n')
		);
	}

	// its buttons are pressed: the editor leaves them their events
	override ignoreEvent() {
		return true;
	}

	override toDOM(view: EditorView) {
		const labels = view.state.facet(labelsOf);
		const box = document.createElement('div');
		const head = document.createElement('div');
		const title = document.createElement('span');
		const go = (step: number) => {
			view.dispatch({ effects: stepChange.of(step) });
			// the box of the one it went to is in the page by now
			view.dom
				.querySelector('.cm-changeBox')
				?.scrollIntoView({ block: 'center' });
		};
		const button = (
			icon: IconName,
			label: string,
			run: () => void,
			isNamed = false,
		) => {
			const made = document.createElement('button');

			made.type = 'button';
			made.append(iconElement(icon));
			if (isNamed) made.append(label);
			made.title = label;
			made.setAttribute('aria-label', label);
			made.addEventListener('click', run);
			head.append(made);
		};
		const close = () => {
			view.dispatch({ effects: openChange.of(null) });
			view.focus();
		};

		box.className = 'cm-changeBox';
		box.dataset.kind = this.change.kind;
		head.className = 'cm-changeBox-head';
		title.textContent = `${labels.kinds[this.change.kind]} · ${labels.of(this.place + 1, this.count)}`;
		head.append(title);

		if (this.count > 1) {
			button('arrow-up', labels.previous, () => go(-1));
			button('arrow-down', labels.next, () => go(1));
		}
		const stage = view.state.facet(stagerOf);

		const { base } = this;

		if (stage && base !== null)
			button(
				'plus',
				labels.stage,
				() => {
					stage(
						stagedWith(
							base,
							view.state.doc.toString(),
							this.change,
						),
					);
					close();
				},
				true,
			);
		if (!view.state.readOnly)
			button(
				'undo',
				labels.revert,
				() => {
					view.dispatch({
						changes: revertOf(view.state, this.change),
						effects: openChange.of(null),
						userEvent: 'input.revert',
					});
					view.focus();
				},
				true,
			);
		if (this.change.before.length > 0)
			button('copy', labels.copy, () => {
				void navigator.clipboard
					.writeText(this.change.before.join('\n'))
					.catch(() => undefined);
			});

		button('close', labels.close, close);
		box.addEventListener('keydown', (event) => {
			if (event.key !== 'Escape') return;

			event.preventDefault();
			event.stopPropagation();
			close();
		});

		const body = drawChange(view.state, this.change.before, this.now);

		box.append(head, body);

		return box;
	}
}

/** The box of the change that is open, under its lines. */
const boxOf = (
	state: EditorState,
	changes: readonly LineChange[],
	open: number | null,
	base: string | null,
): DecorationSet => {
	const change = open === null ? undefined : changes[open];

	if (!change || open === null) return Decoration.none;

	const { from, to } = rangeOf(state, change);
	const now = change.size === 0 ? [] : state.sliceDoc(from, to).split('\n');

	return Decoration.set([
		Decoration.widget({
			block: true,
			// lines taken from the top are told before the first one
			side: change.from === 0 ? -1 : 1,
			widget: new ChangeBox(change, open, changes.length, now, base),
		}).range(to),
	]);
};

const marksField = StateField.define<Marks>({
	create: () => ({
		base: null,
		box: Decoration.none,
		changes: [],
		hovered: null,
		isTooLong: false,
		open: null,
	}),
	// given as it is, not worked out while drawing: what takes room among the lines
	// has to be known before the editor measures them
	provide: (field) => EditorView.decorations.from(field, ({ box }) => box),
	update(marks, transaction) {
		let { base, hovered, open } = marks;
		let isCompared = transaction.docChanged;

		for (const effect of transaction.effects) {
			if (effect.is(setBase)) {
				isCompared ||= effect.value !== base;
				base = effect.value;
			}
			if (effect.is(openChange)) open = effect.value;
			if (effect.is(hoverChange)) hovered = effect.value;
			if (effect.is(stepChange) && open !== null) {
				const count = marks.changes.length;

				open =
					count === 0 ? null : (open + effect.value + count) % count;
			}
		}

		if (isCompared) hovered = null;
		if (!isCompared && open === marks.open)
			return hovered === marks.hovered ? marks : { ...marks, hovered };

		const text =
			isCompared && base !== null ? transaction.newDoc.toString() : '';
		const changes = isCompared
			? base === null
				? []
				: lineChanges(base, text)
			: marks.changes;

		// after a change of the text, what was open may be another change, or none
		if (transaction.docChanged) open = null;

		return {
			base,
			box: boxOf(transaction.state, changes, open, base),
			changes,
			hovered,
			isTooLong: isCompared
				? base !== null && isTooLong(base, text)
				: marks.isTooLong,
			open,
		};
	},
});

/** What an editor marks, for who shows it somewhere else too. */
export type EditorChanges = Pick<Marks, 'changes' | 'isTooLong' | 'open'>;

const NO_CHANGES: EditorChanges = { changes: [], isTooLong: false, open: null };

/**
 * The changes an editor marks. The same object is given while they are the same.
 *
 * @param state - the editor
 *
 * @returns its changes, and which one is open; none for an editor that marks none
 */
export const changesOf = (state: EditorState): EditorChanges =>
	state.field(marksField, false) ?? NO_CHANGES;

/**
 * Goes to the change after the cursor, or before it, round and round.
 *
 * @param step - which way
 *
 * @returns the command; it does nothing with no changes
 */
export const goToChange = (step: -1 | 1) => (view: EditorView) => {
	const { changes } = changesOf(view.state);

	if (changes.length === 0) return false;

	const { doc, selection } = view.state;
	const line = doc.lineAt(selection.main.head).number;
	const at = ({ from }: LineChange) => Math.max(from, 1);
	const next =
		step === 1
			? (changes.find((change) => at(change) > line) ?? changes[0])
			: (changes.findLast((change) => at(change) < line) ??
				changes.at(-1)!);
	const { from } = doc.line(Math.min(at(next), doc.lines));

	view.dispatch({
		effects: EditorView.scrollIntoView(from, { y: 'center' }),
		selection: { anchor: from },
	});
	view.focus();

	return true;
};

/** What a mark says before it is pressed: the change, or the start of it. */
const PEEKED = 8;

const peek = showTooltip.compute([marksField], (state) => {
	const { changes, hovered, open } = state.field(marksField);
	const change = hovered === null ? undefined : changes[hovered];

	if (!change || open === hovered || change.before.length === 0) return null;

	const { from } = rangeOf(state, change);

	return {
		above: false,
		pos: from,
		create: (view) => {
			const dom = document.createElement('div');
			const { before, kind } = change;
			const title = document.createElement('p');

			dom.className = 'cm-changePeek';
			title.textContent = view.state
				.facet(labelsOf)
				.lines(kind, before.length);
			dom.append(
				title,
				drawChange(view.state, before.slice(0, PEEKED), []),
			);

			return { dom };
		},
	};
});

/** Where a mark is in its change: it is rounded at its ends. */
interface MarkPlace {
	isFirst: boolean;
	isHovered: boolean;
	isLast: boolean;
}

class ChangeMark extends GutterMarker {
	constructor(
		readonly kind: LineChange['kind'] | 'removedTop',
		{ isFirst, isHovered, isLast }: MarkPlace,
	) {
		super();
		this.elementClass = [
			'cm-changeMark',
			kind === 'removedTop'
				? 'cm-changeMark-removed cm-changeMark-top'
				: `cm-changeMark-${kind}`,
			isFirst && 'cm-changeMark-first',
			isLast && 'cm-changeMark-last',
			isHovered && 'cm-changeMark-hovered',
		]
			.filter(Boolean)
			.join(' ');
	}

	override eq(other: ChangeMark) {
		return other.elementClass === this.elementClass;
	}
}

const look = EditorView.baseTheme({
	'.cm-changeBox': {
		backgroundColor: 'var(--ui-color-card)',
		borderBlock: '1px solid var(--ui-color-border)',
		borderInlineStart: '3px solid var(--change-color)',
		fontFamily: 'inherit',
		marginBlock: '2px',
	},
	'.cm-changeBox[data-kind="added"]': {
		'--change-color': 'var(--ui-color-success-base)',
	},
	'.cm-changeBox[data-kind="changed"]': {
		'--change-color': 'var(--ui-color-warning-base)',
	},
	'.cm-changeBox[data-kind="removed"]': {
		'--change-color': 'var(--ui-color-danger-base)',
	},
	'.cm-changeBox-head': {
		alignItems: 'center',
		color: 'var(--ui-color-muted-foreground)',
		display: 'flex',
		fontFamily: 'var(--ui-font-sans, system-ui, sans-serif)',
		fontSize: '12px',
		gap: '2px',
		padding: '3px 6px 3px 10px',
	},
	'.cm-changeBox-head > span': { flex: '1' },
	'.cm-changeBox-head > button': {
		alignItems: 'center',
		background: 'none',
		border: 'none',
		borderRadius: 'var(--ui-radius-base, 4px)',
		color: 'inherit',
		cursor: 'default',
		display: 'inline-flex',
		font: 'inherit',
		gap: '4px',
		justifyContent: 'center',
		lineHeight: '1',
		minBlockSize: '24px',
		minInlineSize: '24px',
		padding: '4px 6px',
	},
	'.cm-changeBox-head > button:hover': {
		backgroundColor: 'var(--ui-color-hover)',
		color: 'var(--ui-color-foreground)',
	},
	'.cm-changeBox-head > button:focus-visible': {
		outline: '2px solid var(--ui-color-ring)',
	},
	'.cm-changeBox > pre': {
		fontFamily: 'inherit',
		margin: '0',
		maxBlockSize: '14em',
		overflow: 'auto',
		paddingBlockEnd: '4px',
	},
	'.cm-changeBox > pre > span, .cm-changePeek > pre > span': {
		display: 'block',
		overflowWrap: 'anywhere',
		paddingInline: 'calc(10px + 2ch) 24px',
		textIndent: '-2ch',
		whiteSpace: 'pre-wrap',
	},
	'.cm-changeBox > pre > span > i, .cm-changePeek > pre > span > i': {
		display: 'inline-block',
		fontStyle: 'normal',
		inlineSize: '2ch',
		textIndent: '0',
		opacity: '0.7',
		userSelect: 'none',
	},
	'.cm-changeBox [data-side="before"], .cm-changePeek [data-side="before"]': {
		'--letters':
			'color-mix(in srgb, var(--ui-color-danger-base) 34%, transparent)',
		backgroundColor:
			'color-mix(in srgb, var(--ui-color-danger-base) 14%, transparent)',
	},
	'.cm-changeBox [data-side="now"], .cm-changePeek [data-side="now"]': {
		'--letters':
			'color-mix(in srgb, var(--ui-color-success-base) 34%, transparent)',
		backgroundColor:
			'color-mix(in srgb, var(--ui-color-success-base) 14%, transparent)',
	},
	'.cm-changeLetters': {
		backgroundColor: 'var(--letters)',
		borderRadius: '2px',
	},
	// the place that is pressed is wider than what is drawn in it
	'.cm-changeGutter': { inlineSize: '12px' },
	'.cm-changeGutter .cm-gutterElement': { cursor: 'pointer' },
	'.cm-changeMark': { position: 'relative' },
	'.cm-changeMark-added::before, .cm-changeMark-changed::before': {
		content: '""',
		inlineSize: '4px',
		inset: '0 auto 0 4px',
		position: 'absolute',
	},
	'.cm-changeMark-added::before': {
		backgroundColor: 'var(--ui-color-success-base)',
	},
	// told from the ones that are new by its shape too
	'.cm-changeMark-changed::before': {
		background:
			'repeating-linear-gradient(-45deg, var(--ui-color-warning-base) 0 3px, color-mix(in srgb, var(--ui-color-warning-base) 45%, transparent) 3px 5px)',
	},
	'.cm-changeMark-first::before': {
		borderStartEndRadius: '3px',
		borderStartStartRadius: '3px',
		insetBlockStart: '2px',
	},
	'.cm-changeMark-last::before': {
		borderEndEndRadius: '3px',
		borderEndStartRadius: '3px',
		insetBlockEnd: '2px',
	},
	// lines that are gone: an arrow between the two lines they were in
	'.cm-changeMark-removed::after': {
		borderBlock: '5px solid transparent',
		borderInlineStart: '7px solid var(--ui-color-danger-base)',
		content: '""',
		inset: 'auto auto -5px 3px',
		position: 'absolute',
		zIndex: '1',
	},
	'.cm-changeMark-top::after': { inset: '-5px auto auto 3px' },
	'.cm-changeMark-hovered::before': {
		inlineSize: '6px',
		insetInlineStart: '3px',
	},
	'.cm-changeMark-hovered::after': { borderInlineStartWidth: '9px' },
	'.cm-tooltip.cm-changePeek': {
		backgroundColor: 'var(--ui-color-popover, var(--ui-color-card))',
		border: '1px solid var(--ui-color-line)',
		borderRadius: 'var(--ui-radius-base)',
		boxShadow: 'var(--ui-shadow-md, 0 4px 16px rgb(0 0 0 / 20%))',
		color: 'var(--ui-color-foreground)',
		maxInlineSize: 'min(60ch, 80%)',
		overflow: 'hidden',
		pointerEvents: 'none',
	},
	'.cm-changePeek > p': {
		color: 'var(--ui-color-muted-foreground)',
		fontFamily: 'var(--ui-font-body, system-ui, sans-serif)',
		fontSize: '12px',
		margin: '0',
		padding: '4px 10px',
	},
	'.cm-changePeek > pre': { fontFamily: 'inherit', margin: '0' },
});

/** The change a place of the text is in, by its place among them. */
const placeAt = (view: EditorView, at: number) => {
	const place = changeAt(
		changesOf(view.state).changes,
		view.state.doc.lineAt(at).number,
	);

	return place === -1 ? null : place;
};

/**
 * Marks beside the lines of an editor what changed since its file was staged, as an
 * editor of code does: a green bar for lines that are new, a yellow one for lines that
 * say something else, a red arrow where lines were taken away. A press on a mark opens
 * the change right there: what it said before and what it says now, with the way to the
 * next one and to put it back as it was.
 *
 * It marks nothing until it is told what the repository has (`setBase`).
 *
 * @param labels - what its box says
 *
 * @returns the extension
 */
export const changeGutter = (labels?: ChangeLabels): Extension => [
	labels ? labelsOf.of(labels) : [],
	marksField,
	peek,
	keymap.of([
		{
			key: 'Escape',
			run: (view) => {
				if (changesOf(view.state).open === null) return false;

				view.dispatch({ effects: openChange.of(null) });

				return true;
			},
		},
	]),
	gutter({
		class: 'cm-changeGutter',
		domEventHandlers: {
			mouseleave: (view) => {
				if (view.state.field(marksField).hovered !== null)
					view.dispatch({ effects: hoverChange.of(null) });

				return false;
			},
			mousemove: (view, line) => {
				const { hovered } = view.state.field(marksField);
				const place = placeAt(view, line.from);

				if (hovered !== place)
					view.dispatch({ effects: hoverChange.of(place) });

				return false;
			},
			mousedown: (view, line) => {
				const { open } = view.state.field(marksField);
				const place = placeAt(view, line.from);

				if (place === null) return false;

				view.dispatch({
					effects: openChange.of(open === place ? null : place),
				});
				// its keys are at hand: Escape closes it
				view.focus();

				return true;
			},
		},
		markers: (view) => {
			const { changes, hovered } = view.state.field(marksField);
			const { doc } = view.state;
			const builder = new RangeSetBuilder<GutterMarker>();

			for (const [index, { from, kind, size }] of changes.entries()) {
				const isHovered = index === hovered;

				if (kind === 'removed') {
					const line = doc.line(
						Math.min(Math.max(from, 1), doc.lines),
					);

					builder.add(
						line.from,
						line.from,
						new ChangeMark(from === 0 ? 'removedTop' : kind, {
							isFirst: false,
							isHovered,
							isLast: false,
						}),
					);

					continue;
				}

				const last = Math.min(from + size - 1, doc.lines);

				for (let number = from; number <= last; number += 1) {
					const line = doc.line(number);

					builder.add(
						line.from,
						line.from,
						new ChangeMark(kind, {
							isFirst: number === from,
							isHovered,
							isLast: number === last,
						}),
					);
				}
			}

			return builder.finish();
		},
	}),
	look,
];
