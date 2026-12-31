import { type RegexMatch } from './regex.run.ts';
import {
	type ParsedRegex,
	partsOf,
	type RegexNode,
	type Span,
} from './regex.parse.ts';

/** A stretch of a text that is drawn in its own way. */
export interface Mark extends Span {
	/** What it is: the style sheet says how each is drawn. */
	kind: string;
	/** Said of it when the pointer is over it. */
	title?: string;
}

/** How many colours the groups take, in turn. */
export const GROUP_COLOURS = 5;

/**
 * The colour of a group.
 *
 * @param index - its number
 *
 * @returns the name of its mark
 */
export const groupMark = (index: number) =>
	`group-${(index - 1) % GROUP_COLOURS}`;

/**
 * How an expression is drawn: what each of its parts is, with the signs of a group in the
 * colour of what it takes.
 *
 * @param parsed - the expression, by its parts
 * @param say - what is said of each thing that is wrong
 *
 * @returns the marks
 */
export const paintRegex = (
	{ errors, root }: ParsedRegex,
	say: (code: ParsedRegex['errors'][number]['code']) => string,
): Mark[] => {
	const marks: Mark[] = [];

	const walk = (node: RegexNode) => {
		const { from, to } = node;

		if (node.type === 'quantifier')
			marks.push({ ...node.sign, kind: 'repeat' });
		else if (node.type === 'group') {
			const kind = node.index ? groupMark(node.index) : 'sign';

			marks.push({ from, kind, to: Math.max(from + 1, node.child.from) });
			if (node.child.to < to)
				marks.push({ from: node.child.to, kind, to });
		} else if (node.type === 'alternation')
			for (const { from: next } of node.options.slice(1))
				marks.push({ from: next - 1, kind: 'sign', to: next });
		else if (
			node.type !== 'sequence' &&
			!(node.type === 'char' && !node.isEscaped)
		)
			marks.push({ from, kind: node.type, to });

		for (const part of partsOf(node)) walk(part);
	};

	walk(root);

	return [
		...marks,
		...errors.map(({ code, from, to }) => ({
			from,
			kind: 'wrong',
			title: say(code),
			to,
		})),
	];
};

/**
 * How a text is drawn with what was found in it: each match apart from the one beside it,
 * and what each group took in its colour.
 *
 * @param matches - the matches
 *
 * @returns the marks
 */
export const paintMatches = (matches: readonly RegexMatch[]): Mark[] =>
	matches.flatMap(({ from, groups, to }, index) => [
		{ from, kind: index % 2 === 0 ? 'match' : 'match-other', to },
		...groups.flatMap((group, place) =>
			group ? [{ ...group, kind: groupMark(place + 1) }] : [],
		),
	]);
