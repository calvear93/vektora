import { syntaxTree } from '@codemirror/language';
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
	WidgetType,
} from '@codemirror/view';
import { type LanguageId } from '../language.model.ts';

/*
 * A sample of each colour a text names, before it. A colour is looked for only where one
 * can be: in styles, and inside the strings of anything else. A `#123` of a comment is
 * the number of an issue.
 */

/** The languages of styles: a colour may be anywhere in them. */
const STYLES: ReadonlySet<string> = new Set([
	'css',
	'less',
	'sass',
	'scss',
	'stylus',
]);

/** What a grammar calls the styles written inside another language. */
const IN_STYLES = /^style(?:s|sheet)$/iu;

/** Where `#abc` is not a colour, in styles too: the name of an element. */
const NOT_COLOUR = /comment|idname|selector/iu;

const IN_STRING = /attributevalue|quoted|string|template/iu;

const COLOUR =
	/(?<![\w&\-/])#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{3,4})(?![\w-])|(?<![\w-])(?:hsla?|oklch|rgba?)\([\s\d%+,\-./a-z]{5,60}\)/giu;

/** A number and nothing else: in a string, it may be of an issue. */
const ONLY_DIGITS = /^#\d{3,4}$/u;

/** A colour written in a text, and where. */
export interface WrittenColour {
	colour: string;
	from: number;
}

/** Whether a page can draw it; it is taken as written where that cannot be asked. */
const canDraw = (colour: string) =>
	typeof CSS === 'undefined' ||
	typeof CSS.supports !== 'function' ||
	CSS.supports('color', colour);

const isColourAt = (
	state: EditorState,
	{ colour, from }: WrittenColour,
	isStyle: boolean,
) => {
	let isIn = isStyle;
	let isString = false;

	for (
		let node: null | ReturnType<
			ReturnType<typeof syntaxTree>['resolveInner']
		> = syntaxTree(state).resolveInner(from, 1);
		node;
		node = node.parent
	) {
		if (NOT_COLOUR.test(node.name)) return false;
		if (IN_STYLES.test(node.name)) isIn = true;
		if (IN_STRING.test(node.name)) isString = true;
	}

	if (isIn) return true;
	if (!isString) return false;

	return (
		!ONLY_DIGITS.test(colour) ||
		(/["'`]/u.test(state.sliceDoc(from - 1, from)) &&
			/["'`]/u.test(
				state.sliceDoc(from + colour.length, from + colour.length + 1),
			))
	);
};

/**
 * The colours written in a part of a text.
 *
 * @param state - the text, with its grammar
 * @param part - from where to where
 * @param part.from - where it starts
 * @param part.to - where it ends
 * @param language - its language; nothing for plain text
 *
 * @returns the colours, in their order
 */
export const coloursIn = (
	state: EditorState,
	{ from, to }: { from: number; to: number },
	language: LanguageId | undefined,
): WrittenColour[] => {
	const isStyle = language !== undefined && STYLES.has(language);
	const text = state.sliceDoc(from, to);

	return [...text.matchAll(COLOUR)]
		.map(({ 0: colour, index }) => ({ colour, from: from + index }))
		.filter(
			(found) =>
				canDraw(found.colour) && isColourAt(state, found, isStyle),
		);
};

class Swatch extends WidgetType {
	constructor(private readonly colour: string) {
		super();
	}

	override eq(other: Swatch) {
		return other.colour === this.colour;
	}
	override ignoreEvent() {
		return false;
	}
	toDOM() {
		const box = document.createElement('span');

		box.className = 'cm-swatch';
		box.setAttribute('aria-hidden', 'true');
		box.style.setProperty('--swatch', this.colour);

		return box;
	}
}

const look = EditorView.baseTheme({
	'.cm-swatch': {
		// what is behind one that lets it through
		background:
			'linear-gradient(var(--swatch), var(--swatch)), repeating-conic-gradient(#fff 0 25%, #bbb 0 50%) 0 0 / 0.45em 0.45em',
		border: '1px solid color-mix(in srgb, var(--ui-color-foreground) 45%, transparent)',
		borderRadius: '2px',
		boxSizing: 'border-box',
		display: 'inline-block',
		height: '0.8em',
		marginInlineEnd: '0.3em',
		verticalAlign: '-0.05em',
		width: '0.8em',
	},
});

/**
 * Draws a sample beside each colour that is written.
 *
 * @param language - the language of the text; nothing for plain text
 *
 * @returns the extension
 */
export const colorSwatches = (language: LanguageId | undefined): Extension => {
	const decorate = (view: EditorView): DecorationSet => {
		const found: Array<Range<Decoration>> = [];

		for (const part of view.visibleRanges)
			for (const { colour, from } of coloursIn(
				view.state,
				part,
				language,
			))
				found.push(
					Decoration.widget({
						side: 1,
						widget: new Swatch(colour),
					}).range(from),
				);

		return Decoration.set(found);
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
