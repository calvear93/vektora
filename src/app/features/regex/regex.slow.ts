import { partsOf, type RegexNode, type Span } from './regex.parse.ts';

/*
 * The expressions that can take forever: the ones that have many ways to match the same
 * text, and try them all when it does not match. The usual shapes are known; one that is
 * not here is not said to be safe.
 */

/** Something of an expression that can be slow. */
export interface SlowPart extends Span {
	/**
	 * `nested`: each more letter doubles the time. `twice`: two parts that take the same
	 * letters, one after the other: the time grows with the square of the text.
	 */
	kind: 'nested' | 'twice';
}

/** The characters looked at: the plain ones, and one that stands for all the rest. */
const PLAIN = Array.from({ length: 128 }, (_, code) =>
	String.fromCodePoint(code),
);
const OTHER = '\u{100}';
const ALL = new Set([...PLAIN, OTHER]);

/** How often the inside of something is looked at: an odd expression is not worth more. */
const DEEP = 40;

const only = (test: (char: string) => boolean) =>
	new Set([...ALL].filter(test));

const KINDS: Readonly<Record<string, ReadonlySet<string>>> = {
	any: only((char) => char !== '\n' && char !== '\r'),
	break: only((char) => /[\n\v\f\r]/u.test(char)),
	digit: only((char) => /\d/u.test(char)),
	horizontal: only((char) => char === ' ' || char === '\t'),
	letter: only((char) => /\w/u.test(char)),
	property: ALL,
	space: only((char) => /\s/u.test(char)),
	vertical: only((char) => /[\n\v\f\r]/u.test(char)),
};

const without = (chars: ReadonlySet<string>) =>
	only((char) => !chars.has(char));

const join = (sets: ReadonlyArray<ReadonlySet<string>>) =>
	new Set(sets.flatMap((one) => [...one]));

const meet = (one: ReadonlySet<string>, other: ReadonlySet<string>) =>
	[...one].some((char) => other.has(char));

const charOf = (char: string) => new Set([ALL.has(char) ? char : OTHER]);

/** Whether a part takes room in the text: a look around it and a place do not. */
const takesRoom = (node: RegexNode) =>
	!(
		node.type === 'anchor' ||
		node.type === 'comment' ||
		(node.type === 'group' &&
			['ahead', 'behind', 'notAhead', 'notBehind'].includes(node.kind))
	);

/** Whether a part can match nothing at all. */
const canBeEmpty = (node: RegexNode): boolean => {
	if (!takesRoom(node)) return true;
	if (node.type === 'quantifier')
		return node.min === 0 || canBeEmpty(node.child);
	if (node.type === 'sequence') return node.items.every(canBeEmpty);
	if (node.type === 'alternation') return node.options.some(canBeEmpty);
	if (node.type === 'group') return canBeEmpty(node.child);

	return node.type === 'reference';
};

/** Every character a part can take. */
const charsOf = (node: RegexNode): ReadonlySet<string> => {
	if (!takesRoom(node)) return new Set();

	switch (node.type) {
		case 'char':
			return charOf(node.char);
		case 'class': {
			const items = join(
				node.items.map((item) =>
					item.type === 'range'
						? only(
								(char) =>
									char >= item.first && char <= item.last,
							)
						: charsOf(item),
				),
			);

			return node.isNegated ? without(items) : items;
		}
		case 'reference':
			return ALL;
		case 'shorthand': {
			const kind = KINDS[node.kind];

			return node.isNegated && node.kind !== 'property'
				? without(kind)
				: kind;
		}
		default:
			return join(partsOf(node).map(charsOf));
	}
};

/** The characters a part can begin with. */
const startsOf = (node: RegexNode): ReadonlySet<string> => {
	if (node.type === 'sequence') {
		const reached: Array<ReadonlySet<string>> = [];

		for (const item of node.items) {
			reached.push(startsOf(item));
			if (!canBeEmpty(item)) break;
		}

		return join(reached);
	}
	if (node.type === 'alternation') return join(node.options.map(startsOf));
	if (node.type === 'quantifier' || node.type === 'group')
		return takesRoom(node) ? startsOf(node.child) : new Set();

	return charsOf(node);
};

/** Whether something is repeated with no end, and gives back what it took. */
const isLoose = (node: RegexNode) =>
	node.type === 'quantifier' &&
	node.max === Infinity &&
	node.mode !== 'possessive';

/** The groups around a part do not change what it takes. */
const inside = (node: RegexNode): RegexNode =>
	node.type === 'group' && takesRoom(node) && node.kind !== 'atomic'
		? inside(node.child)
		: node;

/** Whether a part takes one character, always. */
const isOne = (part: RegexNode): boolean => {
	const node = inside(part);

	return ['char', 'class', 'shorthand'].includes(node.type);
};

/**
 * Whether what is repeated can take the same text in more than one way: it ends in
 * something that is repeated too, and what it takes is what the next turn begins with.
 */
const isAmbiguous = (body: RegexNode, starts: ReadonlySet<string>): boolean => {
	const node = inside(body);

	if (node.type === 'quantifier')
		return (
			(isLoose(node) && meet(charsOf(node.child), starts)) ||
			// `(a?b?)*`: what may not be there leaves its place to the one before
			(node.max === Infinity && isAmbiguous(node.child, starts))
		);
	if (node.type === 'sequence') {
		// from the end, while the rest may be nothing
		for (const item of node.items.toReversed()) {
			if (isAmbiguous(item, starts)) return true;
			if (!canBeEmpty(item)) return false;
		}

		return false;
	}
	if (node.type === 'alternation')
		return (
			node.options.some((option) => isAmbiguous(option, starts)) ||
			// `(\w|\d)*`: one letter that two of them take
			node.options.some(
				(option, index) =>
					isOne(option) &&
					node.options
						.slice(index + 1)
						.some(
							(other) =>
								isOne(other) &&
								meet(charsOf(option), charsOf(other)),
						),
			)
		);

	return false;
};

/**
 * What of an expression can be slow.
 *
 * @param root - the expression, by its parts
 *
 * @returns those parts, the worst first
 */
export const slowParts = (root: RegexNode): SlowPart[] => {
	const found: SlowPart[] = [];

	const walk = (node: RegexNode, depth: number) => {
		if (depth > DEEP) return;

		if (
			node.type === 'quantifier' &&
			isLoose(node) &&
			isAmbiguous(node.child, startsOf(node.child))
		) {
			found.push({ from: node.from, kind: 'nested', to: node.to });

			return;
		}

		if (node.type === 'sequence') {
			let last: RegexNode | undefined;

			for (const item of node.items) {
				const one = inside(item);

				if (last && isLoose(one) && meet(charsOf(last), charsOf(one)))
					found.push({ from: last.from, kind: 'twice', to: item.to });

				if (isLoose(one)) last = one;
				else if (!canBeEmpty(item)) last = undefined;
			}
		}

		for (const part of partsOf(node)) walk(part, depth + 1);
	};

	walk(root, 0);

	return found.toSorted((one, other) =>
		one.kind === other.kind
			? one.from - other.from
			: one.kind === 'nested'
				? -1
				: 1,
	);
};
