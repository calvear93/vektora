import { highlightingFor, type Language, language } from '@codemirror/language';
import { type EditorState } from '@codemirror/state';
import { WidgetType } from '@codemirror/view';
import { highlightTree, tags } from '@lezer/highlight';
import { type Letters, type LineKind } from './diff-layout.model.ts';

/** A piece of a line, with the classes it is drawn with. */
export interface Piece {
	classes: string;
	from: number;
	to: number;
}

/** A text longer than this is not coloured where it is only shown to be gone. */
const COLOURED = 200_000;

/** The last text that was coloured: the same one is drawn again when a fold opens. */
let coloured:
	| {
			grammar: Language;
			look: string | null;
			pieces: readonly Piece[];
			text: string;
	  }
	| undefined;

/**
 * Colours a text the way an editor would.
 *
 * @param state - the state of the editor: its grammar and its colours
 * @param text - the text
 *
 * @returns the coloured pieces, by where they are in the text
 */
export const colourText = (
	state: EditorState,
	text: string,
): readonly Piece[] => {
	const grammar = state.facet(language);

	if (!grammar || text.length > COLOURED) return [];

	// another theme colours it with other classes
	const look = highlightingFor(state, [tags.keyword]);

	if (
		coloured?.grammar === grammar &&
		coloured.look === look &&
		coloured.text === text
	)
		return coloured.pieces;

	const pieces: Piece[] = [];

	highlightTree(
		grammar.parser.parse(text),
		{ style: (tags) => highlightingFor(state, tags) },
		(from, to, classes) => pieces.push({ classes, from, to }),
	);

	coloured = { grammar, look, pieces, text };

	return pieces;
};

export interface GoneText {
	/** What is drawn on each of its lines, by the number of the line. */
	kinds: ReadonlyMap<number, LineKind>;
	/** The letters of its lines that changed. */
	letters: readonly Letters[];
	lines: readonly string[];
	/** Where each line starts in the whole text. */
	pieces: readonly Piece[];
	starts: readonly number[];
}

export interface GoneClasses {
	letters: string;
	line: Record<LineKind, string>;
	number: string;
	root: string;
}

/**
 * Draws a line that is only shown: its colours, and over them the letters that changed.
 *
 * @param host - what holds it
 * @param text - the text it is of
 * @param index - which line, from 0
 * @param lettersClass - the class of the letters that changed
 */
export const fillLine = (
	host: HTMLElement,
	{
		letters,
		lines,
		pieces,
		starts,
	}: Pick<GoneText, 'letters' | 'lines' | 'pieces' | 'starts'>,
	index: number,
	lettersClass: string,
) => {
	const text = lines[index];
	const start = starts[index];
	const end = start + text.length;
	const coloured = pieces.filter(({ from, to }) => to > start && from < end);
	const changed = letters.filter((letter) => letter.line === index);
	const cuts = [
		...new Set([
			0,
			text.length,
			...coloured.flatMap(({ from, to }) => [
				Math.max(0, from - start),
				Math.min(text.length, to - start),
			]),
			...changed.flatMap(({ from, to }) => [from, to]),
		]),
	].toSorted((one, other) => one - other);

	for (const [at, from] of cuts.slice(0, -1).entries()) {
		const to = cuts[at + 1];
		const span = document.createElement('span');

		span.className = [
			...coloured
				.filter(
					(piece) =>
						piece.from - start <= from && piece.to - start >= to,
				)
				.map(({ classes }) => classes),
			...(changed.some((letter) => letter.from <= from && letter.to >= to)
				? [lettersClass]
				: []),
		].join(' ');
		span.textContent = text.slice(from, to);
		host.append(span);
	}
};

/** Lines that are not in the text any more, shown where they were. */
export class GoneWidget extends WidgetType {
	constructor(
		readonly height: number,
		readonly from: number,
		readonly to: number,
		readonly text: GoneText,
		readonly classes: GoneClasses,
	) {
		super();
	}

	override get estimatedHeight() {
		return this.height;
	}

	override eq(other: GoneWidget) {
		return (
			this.text === other.text &&
			this.from === other.from &&
			this.to === other.to &&
			this.height === other.height
		);
	}

	override ignoreEvent() {
		return true;
	}

	private lineOf(index: number) {
		const { kinds, lines } = this.text;
		const line = document.createElement('div');

		line.className = `cm-line ${this.classes.line[kinds.get(index) ?? 'removed']}`;
		fillLine(line, this.text, index, this.classes.letters);
		// an empty line is as tall as the others
		if (!lines[index]) line.append(document.createElement('br'));

		return line;
	}

	override toDOM() {
		const root = document.createElement('div');

		root.className = this.classes.root;
		root.style.blockSize = `${this.height}px`;
		for (let index = this.from; index < this.to; index++)
			root.append(this.lineOf(index));

		return root;
	}
}

/** Something a person wrote about some lines, put under them. */
export interface NoteShown {
	id: string;
	/** How tall it is, in lines. */
	lines: number;
	text: string;
}

export interface NoteOptions {
	classes: { button: string; note: string; text: string };
	labels: { edit: string; remove: string };
	onEdit: (id: string) => void;
	onRemove: (id: string) => void;
}

/** A comment of the person, under the lines it is about. */
export class NoteWidget extends WidgetType {
	constructor(
		readonly height: number,
		readonly note: NoteShown,
		readonly options: NoteOptions,
	) {
		super();
	}

	override get estimatedHeight() {
		return this.height;
	}

	override eq(other: NoteWidget) {
		return (
			this.note.id === other.note.id &&
			this.note.text === other.note.text &&
			this.height === other.height
		);
	}

	override ignoreEvent() {
		return true;
	}

	override toDOM() {
		const { classes, labels, onEdit, onRemove } = this.options;
		const root = document.createElement('div');
		const text = document.createElement('p');
		const button = (label: string, run: (id: string) => void) => {
			const element = document.createElement('button');

			element.type = 'button';
			element.className = classes.button;
			element.textContent = label;
			element.addEventListener('click', () => run(this.note.id));

			return element;
		};

		root.className = classes.note;
		root.style.blockSize = `${this.height}px`;
		text.className = classes.text;
		text.textContent = this.note.text;
		root.append(
			text,
			button(labels.edit, onEdit),
			button(labels.remove, onRemove),
		);

		return root;
	}
}
