import { type AppTexts } from '../../i18n/en.ts';
import {
	type ClassNode,
	type GroupNode,
	partsOf,
	type QuantifierNode,
	type RegexNode,
	type ShorthandNode,
	type Span,
} from './regex.parse.ts';

type Words = AppTexts['regex']['parts'];

/** A part of an expression in words. */
export interface ExplainedPart extends Span {
	/** How deep it is in the others. */
	depth: number;
	text: string;
	/** The number of the group, for the one that captures: it has a colour. */
	group?: number;
}

const INVISIBLE: Readonly<Record<string, keyof Words['invisible']>> = {
	'\0': 'nul',
	'\b': 'backspace',
	'\t': 'tab',
	'\n': 'line',
	'\v': 'vertical',
	'\f': 'page',
	'\r': 'return',
	' ': 'space',
	'\u00A0': 'fixedSpace',
};

/** A character, or its name when it is not seen. */
const nameOfChar = (char: string, words: Words) => {
	if (char in INVISIBLE) return words.invisible[INVISIBLE[char]];

	const code = char.codePointAt(0)!;

	return code < 32
		? `U+${code.toString(16).toUpperCase().padStart(4, '0')}`
		: `«${char}»`;
};

const shorthandText = (
	{ isNegated, kind, name }: ShorthandNode,
	words: Words,
) => {
	if (kind === 'property') return words.property(name ?? '', isNegated);

	return isNegated ? words.not[kind] : words.kinds[kind];
};

const classText = ({ isNegated, items }: ClassNode, words: Words): string => {
	const listed = items.map((item) => {
		if (item.type === 'range') return words.range(item.first, item.last);
		if (item.type === 'char') return nameOfChar(item.char, words);
		if (item.type === 'shorthand') return shorthandText(item, words);

		return classText(item, words);
	});

	if (listed.length === 0) return isNegated ? words.anything : words.nothing;

	return words.oneOf(listed.join(', '), isNegated);
};

const timesText = ({ max, min, mode }: QuantifierNode, words: Words) => {
	const times =
		min === 0 && max === 1
			? words.maybe
			: min === max
				? words.exactly(min)
				: max === Infinity
					? min === 0
						? words.anyTimes
						: min === 1
							? words.oneOrMore
							: words.atLeast(min)
					: words.between(min, max);

	return mode === 'greedy' ? times : `${times}, ${words[mode]}`;
};

const groupText = ({ flags, index, kind, name }: GroupNode, words: Words) => {
	if (kind === 'capture')
		return name ? words.namedGroup(index!, name) : words.capture(index!);
	if (kind === 'flags') return words.options(flags ?? '');

	return words.groups[kind];
};

/** What a part is and how many times: before the colon of one with others under it. */
const repeated = (text: string, times: string) =>
	text.endsWith(':')
		? `${text.slice(0, -1)}, ${times}:`
		: `${text}, ${times}`;

/** A part that is said in one line, with nothing under it. */
const plainText = (node: RegexNode, words: Words): string | undefined => {
	switch (node.type) {
		case 'anchor':
			return words.anchors[node.kind];
		case 'char':
			return nameOfChar(node.char, words);
		case 'class':
			return classText(node, words);
		case 'reference':
			return typeof node.target === 'number'
				? words.sameAs(String(node.target))
				: words.sameAs(node.target);
		case 'shorthand':
			return shorthandText(node, words);
		case 'comment':
			return words.comment;
		default:
			return undefined;
	}
};

/** The characters that go one after the other are one text: `abc`. */
const joined = (items: readonly RegexNode[]) => {
	const pieces: Array<RegexNode | (Span & { text: string })> = [];

	for (const item of items) {
		const last = pieces.at(-1);

		// one that is not seen is told apart
		if (
			item.type !== 'char' ||
			(item.char in INVISIBLE && item.char !== ' ')
		)
			pieces.push(item);
		else if (last && 'text' in last) {
			last.text += item.char;
			last.to = item.to;
		} else pieces.push({ from: item.from, text: item.char, to: item.to });
	}

	return pieces;
};

/**
 * An expression in words, part by part, with where each is in it.
 *
 * @param root - the expression, by its parts
 * @param words - the words of the language
 *
 * @returns the parts, in their order
 */
export const explainRegex = (root: RegexNode, words: Words) => {
	const parts: ExplainedPart[] = [];

	const walk = (node: RegexNode, depth: number, times = '') => {
		const add = (text: string, span: Span = node, group?: number) => {
			parts.push({
				depth,
				from: span.from,
				group,
				text: times ? repeated(text, times) : text,
				to: span.to,
			});
		};
		const plain = plainText(node, words);

		if (plain !== undefined) {
			add(plain);

			return;
		}
		if (node.type === 'quantifier') {
			const own = timesText(node, words);
			const before = parts.length;

			walk(node.child, depth, times ? `${own}, ${times}` : own);
			// the sign that repeats it is of it
			if (parts.length > before) parts[before].to = node.to;

			return;
		}
		if (node.type === 'group') {
			add(groupText(node, words), node, node.index);
			if (node.kind !== 'flags' || node.child.to > node.child.from)
				walk(node.child, depth + 1);

			return;
		}
		if (node.type === 'alternation') {
			add(words.either);
			for (const [index, option] of node.options.entries()) {
				if (index > 0)
					parts.push({
						depth: depth + 1,
						from: option.from - 1,
						text: words.or,
						to: option.from,
					});
				if (partsOf(option).length === 0 && option.type === 'sequence')
					parts.push({
						depth: depth + 1,
						from: option.from,
						text: words.nothingHere,
						to: option.to,
					});
				else walk(option, depth + 1);
			}

			return;
		}
		if (node.type === 'sequence')
			for (const piece of joined(node.items))
				if ('text' in piece)
					parts.push({
						depth,
						from: piece.from,
						text:
							[...piece.text].length === 1
								? nameOfChar(piece.text, words)
								: words.text(piece.text),
						to: piece.to,
					});
				else walk(piece, depth);
	};

	walk(root, 0);

	return parts;
};
