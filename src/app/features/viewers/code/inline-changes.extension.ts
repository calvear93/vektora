import {
	type EditorState,
	type Extension,
	RangeSetBuilder,
	StateEffect,
	StateField,
} from '@codemirror/state';
import {
	Decoration,
	type DecorationSet,
	EditorView,
	ViewPlugin,
	type ViewUpdate,
	WidgetType,
} from '@codemirror/view';
import { type Letters } from '../diff/diff-layout.model.ts';
import { colourText, fillLine } from '../diff/diff-widgets.ts';
import { changesOf } from './change-gutter.extension.ts';
import { lettersOf, type LineChange } from './change-gutter.model.ts';

/** How many lines that are gone are drawn of a change; the rest are told by their count. */
const DRAWN = 200;

export interface InlineChangesOptions {
	/** What lines that are gone are called. */
	label: (count: number) => string;
	/** Whether the ones with nothing in their place are folded until they are asked for. */
	foldsRemoved?: boolean;
}

/** The lines a change has now. */
const linesOf = ({ doc }: EditorState, { from, size }: LineChange) =>
	Array.from(
		{ length: Math.min(size, doc.lines - from + 1) },
		(_, at) => doc.line(from + at).text,
	);

/** The letters of a change are worked out once: a scroll draws it again. */
const known = new WeakMap<
	LineChange,
	{ letters: ReturnType<typeof lettersOf>; now: string }
>();

const lettersIn = (state: EditorState, change: LineChange) => {
	const lines = linesOf(state, change);
	const now = lines.join('\n');
	const held = known.get(change);

	if (held?.now === now) return held.letters;

	const letters = lettersOf(change.before, lines);

	known.set(change, { letters, now });

	return letters;
};

/** One line alone takes less room than what would stand for it. */
const LEAST = 2;

/** Folds lines that are gone, or opens them: by what they said. */
const turnGone = StateEffect.define<string>();

/** Lines that are not in the text any more, where they were: seen, and never typed in. */
class GoneLines extends WidgetType {
	constructor(
		readonly lines: readonly string[],
		readonly letters: readonly Letters[],
		readonly label: string,
		/** Whether they are on show; nothing when they cannot be folded. */
		readonly isOpen?: boolean,
	) {
		super();
	}

	override eq(other: GoneLines) {
		return (
			other.isOpen === this.isOpen &&
			other.lines.join('\n') === this.lines.join('\n') &&
			JSON.stringify(other.letters) === JSON.stringify(this.letters)
		);
	}

	// a press on them is not one on the text
	override ignoreEvent() {
		return true;
	}

	override toDOM(view: EditorView) {
		const root = document.createElement('div');

		root.className = 'cm-goneLines';
		root.setAttribute('role', 'note');
		root.setAttribute('aria-label', this.label);
		if (this.isOpen !== undefined) {
			const bar = document.createElement('button');

			bar.type = 'button';
			bar.className = 'cm-goneBar';
			bar.textContent = this.label;
			bar.setAttribute('aria-expanded', String(this.isOpen));
			bar.addEventListener('click', () =>
				view.dispatch({
					effects: turnGone.of(this.lines.join('\n')),
				}),
			);
			root.append(bar);
		}
		if (this.isOpen === false) return root;

		const lines = this.lines.slice(0, DRAWN);
		const starts = [0];

		for (const line of lines) starts.push(starts.at(-1)! + line.length + 1);

		const text = {
			letters: this.letters,
			lines,
			pieces: colourText(view.state, lines.join('\n')),
			starts,
		};

		for (const index of lines.keys()) {
			const line = document.createElement('div');

			fillLine(line, text, index, 'cm-goneLetters');
			if (!lines[index]) line.append(document.createElement('br'));
			root.append(line);
		}
		if (this.lines.length > DRAWN) {
			const rest = document.createElement('div');

			rest.textContent = `… +${this.lines.length - DRAWN}`;
			root.append(rest);
		}

		return root;
	}
}

const goneIn = (
	state: EditorState,
	{ foldsRemoved, label }: InlineChangesOptions,
	opened: ReadonlySet<string>,
) => {
	const { doc } = state;
	const builder = new RangeSetBuilder<Decoration>();

	for (const change of changesOf(state).changes) {
		const { before, from, kind } = change;

		if (before.length === 0) continue;

		// before the lines that took their place, or after the one they were under
		const isUnder = kind === 'removed' && from > 0;
		const line = doc.line(Math.min(Math.max(from, 1), doc.lines));
		const at = isUnder ? line.to : line.from;

		builder.add(
			at,
			at,
			Decoration.widget({
				block: true,
				side: isUnder ? 1 : -1,
				widget: new GoneLines(
					before,
					kind === 'changed' ? lettersIn(state, change).before : [],
					label(before.length),
					foldsRemoved && kind === 'removed' && before.length >= LEAST
						? opened.has(before.join('\n'))
						: undefined,
				),
			}),
		);
	}

	return builder.finish();
};

/** What takes room among the lines has to be known before the editor measures them. */
const goneField = (options: InlineChangesOptions) =>
	StateField.define<{ gone: DecorationSet; opened: ReadonlySet<string> }>({
		create: (state) => ({
			gone: goneIn(state, options, new Set()),
			opened: new Set(),
		}),
		provide: (field) =>
			EditorView.decorations.from(field, ({ gone }) => gone),
		update: (held, { effects, startState, state }) => {
			const turned = effects.filter((effect) => effect.is(turnGone));

			if (
				turned.length === 0 &&
				changesOf(startState).changes === changesOf(state).changes
			)
				return held;

			const opened = new Set(held.opened);

			for (const { value } of turned)
				if (!opened.delete(value)) opened.add(value);

			return { gone: goneIn(state, options, opened), opened };
		},
	});

const LINES = {
	added: Decoration.line({ class: 'cm-lineAdded' }),
	changed: Decoration.line({ class: 'cm-lineChanged' }),
};
const LETTERS = Decoration.mark({ class: 'cm-lineLetters' });

/** Marks the lines in sight that came or are another, and the letters that changed. */
const marked = ViewPlugin.fromClass(
	class {
		decorations: DecorationSet;

		constructor(view: EditorView) {
			this.decorations = this.read(view);
		}

		update({
			docChanged,
			startState,
			state,
			view,
			viewportChanged,
		}: ViewUpdate) {
			if (
				docChanged ||
				viewportChanged ||
				changesOf(startState).changes !== changesOf(state).changes
			)
				this.decorations = this.read(view);
		}

		read({ state, viewport }: EditorView) {
			const { doc } = state;
			const builder = new RangeSetBuilder<Decoration>();
			const first = doc.lineAt(viewport.from).number;
			const last = doc.lineAt(viewport.to).number;

			for (const change of changesOf(state).changes) {
				const { from, kind, size } = change;

				if (kind === 'removed' || from + size <= first) continue;
				if (from > last) break;

				const letters =
					kind === 'changed'
						? Map.groupBy(
								lettersIn(state, change).now,
								({ line }) => line,
							)
						: undefined;

				for (
					let number = Math.max(from, first);
					number <= Math.min(from + size - 1, last);
					number += 1
				) {
					const line = doc.line(number);

					builder.add(line.from, line.from, LINES[kind]);
					for (const { from: start, to } of letters?.get(
						number - from,
					) ?? [])
						builder.add(line.from + start, line.from + to, LETTERS);
				}
			}

			return builder.finish();
		}
	},
	{ decorations: ({ decorations }) => decorations },
);

const tint = (tone: string, strength: number) =>
	`color-mix(in srgb, var(--ui-color-${tone}-base) ${strength}%, transparent)`;

const look = EditorView.baseTheme({
	'.cm-goneBar': {
		'&::before': {
			content: '"▸"',
			display: 'inline-block',
			width: '1.4em',
		},
		"&[aria-expanded='true']::before": { content: '"▾"' },
		'&:focus-visible': {
			outline: 'var(--ui-ring-width) solid var(--ui-color-ring)',
			outlineOffset: 'calc(var(--ui-ring-width) * -1)',
		},
		'&:hover': { backgroundColor: tint('danger', 9) },
		background: 'none',
		border: '0',
		color: 'var(--ui-color-danger-text)',
		cursor: 'pointer',
		display: 'block',
		font: 'inherit',
		fontFamily: 'var(--ui-font-body)',
		fontSize: 'var(--ui-font-size-12)',
		paddingInline: '8px',
		textAlign: 'start',
		width: '100%',
	},
	'.cm-goneLetters': {
		backgroundColor: tint('danger', 28),
		borderRadius: '2px',
	},
	'.cm-goneLines': {
		backgroundColor: tint('danger', 9),
		boxShadow: 'inset 3px 0 var(--ui-color-danger-base)',
		cursor: 'default',
		userSelect: 'none',
	},
	'.cm-goneLines > div': {
		opacity: '0.72',
		overflowWrap: 'anywhere',
		paddingInline: '8px 24px',
		textDecoration:
			'line-through color-mix(in srgb, currentcolor 45%, transparent)',
		whiteSpace: 'pre-wrap',
	},
	'.cm-lineAdded': { backgroundColor: tint('success', 12) },
	'.cm-lineChanged': { backgroundColor: tint('warning', 11) },
	'.cm-lineLetters': {
		backgroundColor: tint('warning', 32),
		borderRadius: '2px',
	},
});

/**
 * Shows among the lines of an editor what changed in them: the ones that came and the
 * ones that are another over a soft ground, the letters that changed marked, and what
 * went in its place, struck through. What went is only drawn: it is not in the text, so it
 * is neither copied, searched nor saved. It goes with `changeGutter`, which compares.
 *
 * @param options - what lines that are gone are called, and whether they are folded
 *
 * @returns the extension
 */
export const inlineChanges = (options: InlineChangesOptions): Extension => [
	goneField(options),
	marked,
	look,
];
