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
	showTooltip,
	type Tooltip,
	ViewPlugin,
	type ViewUpdate,
	WidgetType,
} from '@codemirror/view';
import { type BlamePart } from '../../git/git.model.ts';
import {
	freshness,
	hueOf,
	initialsOf,
	ownersOf,
	type TextBlame,
} from './blame.model.ts';

/** Where who shows the editor draws the card of a commit, and which one. */
export interface AuthorCard {
	/** Closes it: something was done from it. */
	close: () => void;
	host: HTMLElement;
	/** The line it was asked from, from 1. */
	line: number;
	part: BlamePart;
}

export interface BlameOptions {
	/** Said of the column, for who cannot see it. */
	label: string;
	/** Said of the lines that are in no commit. */
	uncommitted: string;
	/** Called with the card that opens; `null` once it closes. */
	onCard?: (card: AuthorCard | null) => void;
	/** How long ago something was. */
	when: (time: number) => string;
}

const optionsOf = Facet.define<BlameOptions, BlameOptions | null>({
	combine: (given) => given[0] ?? null,
});

/** Tells the editor who wrote its text; `null` while it is not known. */
export const setBlame = StateEffect.define<TextBlame | null>();

const pointCommit = StateEffect.define<string | null>();

const openCard = StateEffect.define<{ line: number; part: BlamePart } | null>();

interface Blame {
	blame: TextBlame | null;
	card: { line: number; part: BlamePart } | null;
	/** How recent each part is, from 0 to 1. */
	fresh: (part: BlamePart) => number;
	owners: ReturnType<typeof ownersOf>;
	/** The commit the pointer is over. */
	pointed: string | null;
	tooltip: Tooltip | null;
}

/** How long the pointer rests before the card opens, and how long it stays without it. */
const RESTS = 450;
const LEAVES = 220;

/** The pointer of each editor, on its way to open a card or to leave one. */
const timers = new WeakMap<EditorView, ReturnType<typeof setTimeout>>();

const askCard = (
	view: EditorView,
	card: { line: number; part: BlamePart } | null,
) => {
	clearTimeout(timers.get(view));
	timers.set(
		view,
		setTimeout(
			() => {
				if (view.dom.isConnected)
					view.dispatch({ effects: openCard.of(card) });
			},
			card ? RESTS : LEAVES,
		),
	);
};

/** The card of a commit, by its line. The same one stays while the pointer goes into it. */
const cardAt = (
	state: EditorState,
	card: { line: number; part: BlamePart } | null,
): Tooltip | null =>
	card && card.line <= state.doc.lines
		? {
				above: false,
				pos: state.doc.line(card.line).from,
				create: (view) => {
					const dom = document.createElement('div');
					const onCard = view.state.facet(optionsOf)?.onCard;

					dom.className = 'cm-authorCard';
					// the pointer may go into it, to copy or to press something
					dom.addEventListener('mouseenter', () =>
						clearTimeout(timers.get(view)),
					);
					dom.addEventListener('mouseleave', () =>
						askCard(view, null),
					);
					dom.addEventListener('keydown', (event) => {
						if (event.key !== 'Escape') return;

						event.stopPropagation();
						view.dispatch({ effects: openCard.of(null) });
						view.focus();
					});

					return {
						dom,
						destroy: () => onCard?.(null),
						mount: () =>
							onCard?.({
								...card,
								host: dom,
								close: () => {
									clearTimeout(timers.get(view));
									view.dispatch({
										effects: openCard.of(null),
									});
								},
							}),
					};
				},
			}
		: null;

const blameField = StateField.define<Blame>({
	provide: (field) => showTooltip.from(field, ({ tooltip }) => tooltip),
	create: () => ({
		blame: null,
		card: null,
		fresh: () => 1,
		owners: null,
		pointed: null,
		tooltip: null,
	}),
	update(held, transaction) {
		const { docChanged, effects, newDoc } = transaction;
		let { blame, card, fresh, owners, pointed } = held;
		let isTold = false;

		for (const effect of effects) {
			if (effect.is(setBlame) && effect.value !== blame) {
				blame = effect.value;
				isTold = true;
			}
			if (effect.is(pointCommit)) pointed = effect.value;
			if (effect.is(openCard)) card = effect.value;
		}

		if (isTold) fresh = freshness(blame?.parts ?? []);
		if (isTold || docChanged) {
			owners = blame && ownersOf(blame, newDoc.toString());
			card = null;
		}

		return blame === held.blame &&
			owners === held.owners &&
			card === held.card &&
			pointed === held.pointed
			? held
			: {
					blame,
					card,
					fresh,
					owners,
					pointed,
					tooltip:
						card === held.card
							? held.tooltip
							: cardAt(transaction.state, card),
				};
	},
});

/**
 * Who wrote a line of an editor.
 *
 * @param state - the editor
 * @param line - the line, from 1
 *
 * @returns the part; nothing for a line that is new, or while it is not known
 */
export const authorOf = (state: EditorState, line: number) =>
	state.field(blameField, false)?.owners?.[line - 1];

/** The lines of the commit the pointer is over, all along the text. */
const together = ViewPlugin.fromClass(
	class {
		decorations: DecorationSet;

		constructor(view: EditorView) {
			this.decorations = this.read(view);
		}

		update({ startState, state, view, viewportChanged }: ViewUpdate) {
			if (
				viewportChanged ||
				startState.field(blameField) !== state.field(blameField)
			)
				this.decorations = this.read(view);
		}

		read({ state, viewport }: EditorView) {
			const { owners, pointed } = state.field(blameField);
			const builder = new RangeSetBuilder<Decoration>();

			if (!pointed || !owners) return Decoration.none;

			const { doc } = state;
			const last = doc.lineAt(viewport.to).number;

			for (
				let line = doc.lineAt(viewport.from).number;
				line <= last;
				line += 1
			)
				if (owners[line - 1]?.hash === pointed) {
					const { from } = doc.line(line);

					builder.add(
						from,
						from,
						Decoration.line({ class: 'cm-sameCommit' }),
					);
				}

			return builder.finish();
		}
	},
	{ decorations: ({ decorations }) => decorations },
);

const chipOf = (author: string) => {
	const chip = document.createElement('b');

	chip.className = 'cm-authorChip';
	chip.textContent = initialsOf(author);
	chip.style.setProperty('--hue', String(hueOf(author)));

	return chip;
};

class AuthorMarker extends GutterMarker {
	constructor(
		readonly part: BlamePart | undefined,
		readonly isFirst: boolean,
		readonly isPointed: boolean,
		readonly age: number,
		readonly options: BlameOptions,
	) {
		super();
		this.elementClass = [
			'cm-author',
			isFirst && 'cm-author-first',
			isPointed && 'cm-author-pointed',
			!part && 'cm-author-new',
		]
			.filter(Boolean)
			.join(' ');
	}

	override eq(other: AuthorMarker) {
		return (
			other.part === this.part &&
			other.elementClass === this.elementClass &&
			other.age === this.age &&
			other.options === this.options
		);
	}

	override toDOM() {
		const { age, isFirst, options, part } = this;
		const root = document.createElement('span');

		root.style.setProperty('--age', age.toFixed(2));
		if (!isFirst) return root;

		if (!part) {
			root.append(options.uncommitted);

			return root;
		}

		const name = document.createElement('span');
		const subject = document.createElement('span');
		const when = document.createElement('time');

		name.className = 'cm-authorName';
		name.textContent = part.author;
		subject.className = 'cm-authorSubject';
		subject.textContent = part.subject;
		when.textContent = options.when(part.time);
		root.append(chipOf(part.author), name, subject, when);

		return root;
	}
}

/** How wide the column is, for every editor: what was chosen last. */
const WIDTH_KEY = 'vektora.author-width';
const [LEAST, USUAL, MOST] = [72, 280, 560];

const widthKept = () => {
	const kept = Number(globalThis.localStorage?.getItem(WIDTH_KEY));

	return kept >= LEAST && kept <= MOST ? kept : USUAL;
};

/** Lets the edge of the column be dragged. */
const startResize = (view: EditorView, event: MouseEvent) => {
	const column = view.dom.querySelector<HTMLElement>('.cm-authorGutter');

	if (!column) return false;

	const { right, width } = column.getBoundingClientRect();

	if (event.button !== 0 || event.clientX < right - 7) return false;

	let now = width;
	const move = ({ clientX }: PointerEvent) => {
		now = Math.min(
			Math.max(width + clientX - event.clientX, LEAST),
			Math.min(MOST, view.dom.clientWidth * 0.6),
		);
		view.dom.style.setProperty('--author-width', `${now}px`);
		view.requestMeasure();
	};
	const stop = () => {
		globalThis.removeEventListener('pointermove', move);
		globalThis.removeEventListener('pointerup', stop);
		globalThis.removeEventListener('pointercancel', stop);
		globalThis.localStorage?.setItem(WIDTH_KEY, String(Math.round(now)));
	};

	globalThis.addEventListener('pointermove', move);
	globalThis.addEventListener('pointerup', stop);
	globalThis.addEventListener('pointercancel', stop);

	return true;
};

const column = (label: string): Extension => [
	EditorView.editorAttributes.of(() => ({
		style: `--author-width: ${widthKept()}px`,
	})),
	together,
	gutter({
		class: 'cm-authorGutter',
		domEventHandlers: {
			mousedown: (view, _line, event) =>
				startResize(view, event as MouseEvent),
			mouseleave: (view) => {
				askCard(view, null);
				view.dispatch({ effects: pointCommit.of(null) });

				return false;
			},
			mousemove: (view, block, event) => {
				const line = view.state.doc.lineAt(block.from).number;
				const part = authorOf(view.state, line);
				const { card, pointed } = view.state.field(blameField);
				const hash = part?.hash ?? null;

				if ((event as MouseEvent).buttons > 0) return false;
				if (pointed !== hash) {
					view.dispatch({ effects: pointCommit.of(hash) });
					askCard(view, part ? { line, part } : null);
				} else if (part && card?.part.hash !== hash && !card)
					askCard(view, { line, part });

				return false;
			},
		},
		lineMarker: (view, block) => {
			const { fresh, owners, pointed } = view.state.field(blameField);
			const options = view.state.facet(optionsOf);

			if (!owners || !options) return null;

			const line = view.state.doc.lineAt(block.from).number;
			const part = owners[line - 1];

			// the empty line after the last break is of nobody
			if (!part && line > owners.length) return null;

			return new AuthorMarker(
				part,
				line === 1 || owners[line - 2]?.hash !== part?.hash,
				part !== undefined && part.hash === pointed,
				part ? fresh(part) : 1,
				options,
			);
		},
		lineMarkerChange: ({ startState, state }) =>
			startState.field(blameField) !== state.field(blameField),
	}),
	EditorView.updateListener.of(({ view }) => {
		view.dom
			.querySelector('.cm-authorGutter')
			?.setAttribute('aria-label', label);
	}),
];

/** Who wrote the line of the cursor, after its end. It is drawn: it is not in the text. */
class LineAuthor extends WidgetType {
	constructor(
		readonly part: BlamePart | undefined,
		readonly line: number,
		readonly text: string,
	) {
		super();
	}

	override eq(other: LineAuthor) {
		return other.text === this.text && other.line === this.line;
	}

	override ignoreEvent() {
		return false;
	}

	override toDOM(view: EditorView) {
		const root = document.createElement('span');
		const { line, part } = this;

		root.className = 'cm-lineAuthor';
		root.textContent = this.text;
		if (part) {
			root.addEventListener('mouseenter', () =>
				askCard(view, { line, part }),
			);
			root.addEventListener('mouseleave', () => askCard(view, null));
		}

		return root;
	}
}

const inLine = ViewPlugin.fromClass(
	class {
		decorations: DecorationSet;

		constructor(view: EditorView) {
			this.decorations = this.read(view.state);
		}

		update({ docChanged, selectionSet, startState, state }: ViewUpdate) {
			if (
				docChanged ||
				selectionSet ||
				startState.field(blameField) !== state.field(blameField)
			)
				this.decorations = this.read(state);
		}

		read(state: EditorState) {
			const { owners } = state.field(blameField);
			const options = state.facet(optionsOf);
			const line = state.doc.lineAt(state.selection.main.head);

			if (!owners || !options || line.number > owners.length)
				return Decoration.none;

			const part = owners[line.number - 1];
			const text = part
				? `${part.author}, ${options.when(part.time)} · ${part.subject}`
				: options.uncommitted;

			return Decoration.set(
				Decoration.widget({
					side: 1,
					widget: new LineAuthor(part, line.number, text),
				}).range(line.to),
			);
		}
	},
	{ decorations: ({ decorations }) => decorations },
);

const look = EditorView.baseTheme({
	'.cm-author > span': {
		alignItems: 'center',
		boxShadow:
			'inset 3px 0 color-mix(in srgb, var(--ui-color-primary) calc(12% + 88% * var(--age, 1)), transparent)',
		display: 'flex',
		gap: '6px',
		height: '100%',
		overflow: 'hidden',
		paddingInline: '9px 8px',
	},
	'.cm-author-first': {
		boxShadow:
			'inset 0 1px color-mix(in srgb, var(--ui-color-foreground) 9%, transparent)',
	},
	'.cm-author-new > span': {
		boxShadow: 'inset 3px 0 var(--ui-color-warning-base)',
		fontStyle: 'italic',
	},
	'.cm-author-pointed, .cm-sameCommit': {
		backgroundColor:
			'color-mix(in srgb, var(--ui-color-primary) 11%, transparent)',
	},
	'.cm-authorChip': {
		alignItems: 'center',
		backgroundColor: 'oklch(0.5 0.12 var(--hue))',
		borderRadius: '999px',
		color: '#fff',
		display: 'inline-flex',
		flex: 'none',
		fontSize: '9px',
		fontWeight: '600',
		height: '16px',
		justifyContent: 'center',
		lineHeight: '1',
		width: '16px',
	},
	'.cm-authorGutter': {
		borderInlineEnd:
			'1px solid color-mix(in srgb, var(--ui-color-foreground) 9%, transparent)',
		color: 'var(--ui-color-muted-foreground)',
		containerType: 'inline-size',
		fontFamily: 'var(--ui-font-body, system-ui, sans-serif)',
		fontSize: '11.5px',
		inlineSize: 'min(var(--author-width, 280px), 45cqi)',
		letterSpacing: 'normal',
		position: 'relative',
		whiteSpace: 'nowrap',
	},
	// its edge is dragged
	'.cm-authorGutter::after': {
		content: '""',
		cursor: 'col-resize',
		inset: '0 0 0 auto',
		position: 'absolute',
		width: '7px',
	},
	'.cm-authorName': {
		flex: 'none',
		maxWidth: '12ch',
		overflow: 'hidden',
		textOverflow: 'ellipsis',
	},
	'.cm-authorSubject': {
		flex: '1',
		minWidth: '0',
		opacity: '0.75',
		overflow: 'hidden',
		textOverflow: 'ellipsis',
	},
	'.cm-author time': { flex: 'none', marginInlineStart: 'auto' },
	'.cm-lineAuthor': {
		color: 'color-mix(in srgb, var(--ui-color-muted-foreground) 70%, transparent)',
		fontStyle: 'italic',
		marginInlineStart: '3ch',
		pointerEvents: 'auto',
		userSelect: 'none',
		whiteSpace: 'pre',
	},
	'.cm-tooltip.cm-authorCard': {
		backgroundColor: 'var(--ui-color-popover, var(--ui-color-card))',
		border: '1px solid var(--ui-color-line)',
		borderRadius: 'var(--ui-radius-lg, 10px)',
		boxShadow: 'var(--ui-shadow-lg, 0 8px 28px rgb(0 0 0 / 22%))',
		color: 'var(--ui-color-foreground)',
		fontFamily: 'var(--ui-font-body, system-ui, sans-serif)',
		inlineSize: 'min(34rem, 92%)',
		zIndex: '60',
	},
	'@container (width < 170px)': {
		'.cm-authorName, .cm-authorSubject': { display: 'none' },
	},
});

/**
 * Says who wrote the lines of an editor: in a column beside them, a block for each commit,
 * and after the end of the line of the cursor. The lines of the commit under the pointer
 * are lit all along the text, and its card opens where the pointer rests. What is written
 * since is of nobody until it is in a commit.
 *
 * It says nothing until it is told who wrote the text (`setBlame`).
 *
 * @param options - what it says, and where the card is drawn
 * @param shown - which of the two are shown
 * @param shown.hasColumn - the column
 * @param shown.isInLine - the one of the line of the cursor
 *
 * @returns the extension
 */
export const blameAuthors = (
	options: BlameOptions,
	{ hasColumn, isInLine }: { hasColumn: boolean; isInLine: boolean },
): Extension =>
	hasColumn || isInLine
		? [
				optionsOf.of(options),
				blameField,
				hasColumn ? column(options.label) : [],
				isInLine ? inLine : [],
				look,
			]
		: [];
