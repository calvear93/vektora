import { type RegexEngine } from './regex.model.ts';

/*
 * An expression by its parts, with where each is in it. The engine is the one that says
 * whether it is right; this says what each part is, and where one is wrong: the engine of
 * JavaScript does not tell the place.
 */

/** Where something is in the expression. */
export interface Span {
	from: number;
	to: number;
}

/** What a group is for. */
export type GroupKind =
	| 'ahead'
	| 'atomic'
	| 'behind'
	| 'capture'
	| 'flags'
	| 'notAhead'
	| 'notBehind'
	| 'plain';

/** The kinds of character an escape stands for. */
export type ShorthandKind =
	| 'any'
	| 'break'
	| 'digit'
	| 'horizontal'
	| 'letter'
	| 'property'
	| 'space'
	| 'vertical';

/** The places an expression can ask to be at. */
export type AnchorKind =
	| 'boundary'
	| 'end'
	| 'last'
	| 'notBoundary'
	| 'start'
	| 'textEnd'
	| 'textEndBreak'
	| 'textStart';

export interface CharNode extends Span {
	type: 'char';
	/** The character it is, once its escape is read. */
	char: string;
	isEscaped: boolean;
}

export interface ShorthandNode extends Span {
	type: 'shorthand';
	isNegated: boolean;
	kind: ShorthandKind;
	/** Of a property: `Lu`, `Script=Greek`. */
	name?: string;
}

export interface RangeNode extends Span {
	type: 'range';
	first: string;
	last: string;
}

export interface ClassNode extends Span {
	type: 'class';
	isNegated: boolean;
	items: Array<CharNode | ClassNode | RangeNode | ShorthandNode>;
}

export interface GroupNode extends Span {
	type: 'group';
	child: RegexNode;
	kind: GroupKind;
	/** Of one that captures: its number, and its name when it has one. */
	index?: number;
	name?: string;
	/** Of one that changes the options: `i-m`. */
	flags?: string;
}

export interface QuantifierNode extends Span {
	type: 'quantifier';
	child: RegexNode;
	max: number;
	min: number;
	mode: 'greedy' | 'lazy' | 'possessive';
	/** Where its sign is: `+`, `{2,3}?`. */
	sign: Span;
}

export type RegexNode =
	| CharNode
	| ClassNode
	| GroupNode
	| QuantifierNode
	| ShorthandNode
	| (Span & { type: 'alternation'; options: RegexNode[] })
	| (Span & { type: 'anchor'; kind: AnchorKind })
	| (Span & { type: 'comment' })
	| (Span & { type: 'reference'; target: number | string })
	| (Span & { type: 'sequence'; items: RegexNode[] });

/** What can be wrong in an expression. */
export type RegexFault =
	| 'badEscape'
	| 'badName'
	| 'badRange'
	| 'badRepeat'
	| 'closeGroup'
	| 'endEscape'
	| 'noGroup'
	| 'nothingToRepeat'
	| 'notHere'
	| 'openClass'
	| 'openGroup'
	| 'sameName';

/** Something that is wrong, and where. */
export interface RegexError extends Span {
	code: RegexFault;
}

/** What an engine reads in its own way, and is worth to know. */
export type RegexNote = 'endBeforeBreak' | 'silentEscape' | 'unicodeKinds';

export interface ParsedRegex {
	errors: RegexError[];
	/** How many groups capture. */
	groups: number;
	/** The name of each group that has one, by its number. */
	names: ReadonlyMap<number, string>;
	notes: ReadonlySet<RegexNote>;
	root: RegexNode;
}

const NAME = /^[\p{ID_Start}$_][\p{ID_Continue}$]*$/u;
/** ICU takes letters and figures alone. */
const ICU_NAME = /^[a-z][\da-z]*$/iu;

const SHORTHANDS: Readonly<Record<string, ShorthandKind>> = {
	d: 'digit',
	s: 'space',
	w: 'letter',
};
/** The ones ICU alone knows. */
const ICU_SHORTHANDS: Readonly<Record<string, ShorthandKind>> = {
	h: 'horizontal',
	v: 'vertical',
};
const ICU_ANCHORS: Readonly<Record<string, AnchorKind>> = {
	A: 'textStart',
	G: 'last',
	Z: 'textEndBreak',
	z: 'textEnd',
};
const CONTROLS: Readonly<Record<string, string>> = {
	f: '\f',
	n: '\n',
	r: '\r',
	t: '\t',
	v: '\v',
};

/** What an escape may be of with the option `u`: the rest is an error there. */
const SYNTAX = /[$()*+./?[\\\]^{|}]/u;

const AHEADS: ReadonlyArray<readonly [sign: string, kind: GroupKind]> = [
	['?:', 'plain'],
	['?=', 'ahead'],
	['?!', 'notAhead'],
	['?<=', 'behind'],
	['?<!', 'notBehind'],
	['?>', 'atomic'],
];

const QUANTIFIER = /^\{(?<min>\d+)(?<range>,(?<max>\d*))?\}/u;

/** Reads an expression from its start, one part after the other. */
class Reader {
	at = 0;
	readonly errors: RegexError[] = [];
	groups = 0;
	readonly names = new Map<number, string>();
	readonly notes = new Set<RegexNote>();
	private readonly references: Array<Span & { target: number | string }> = [];
	/** Whether the spaces and what follows a `#` are not of it. */
	private hasComments: boolean;

	constructor(
		private readonly text: string,
		private readonly engine: RegexEngine,
		private readonly flags: string,
	) {
		this.hasComments = engine === 'icu' && flags.includes('x');
	}

	private get isIcu() {
		return this.engine === 'icu';
	}

	private fail(code: RegexFault, from: number, to = this.at) {
		this.errors.push({ code, from, to: Math.max(to, from + 1) });
	}

	private sees(sign: string) {
		return this.text.startsWith(sign, this.at);
	}

	/** The character here, whole: two units for the ones past the first plane. */
	private take() {
		const char = String.fromCodePoint(this.text.codePointAt(this.at)!);

		this.at += char.length;

		return char;
	}

	readAll(): RegexNode {
		let root = this.readOptions();

		// one that closes nothing: it is told, and what follows is read as well
		while (this.at < this.text.length) {
			this.at += 1;
			this.fail('closeGroup', this.at - 1);

			const rest = this.readOptions();

			root = {
				from: 0,
				items: [root, rest],
				to: this.at,
				type: 'sequence',
			};
		}

		for (const { from, to, target } of this.references)
			if (
				typeof target === 'number'
					? target > this.groups
					: ![...this.names.values()].includes(target)
			)
				this.fail('noGroup', from, to);

		return root;
	}

	/** Reads up to the end, or to the `)` of the group it is in. */
	private readOptions(): RegexNode {
		const from = this.at;
		const options = [this.readSequence()];

		while (this.sees('|')) {
			this.at += 1;
			options.push(this.readSequence());
		}

		return options.length === 1
			? options[0]
			: { from, options, to: this.at, type: 'alternation' };
	}

	private readSequence(): RegexNode {
		const from = this.at;
		const items: RegexNode[] = [];

		while (
			this.at < this.text.length &&
			!this.sees('|') &&
			!this.sees(')')
		) {
			const start = this.at;
			const item = this.readItem();

			if (item) items.push(this.readQuantifiers(item));
			// nothing was read of it: what is here is passed over
			if (this.at === start) this.at += 1;
		}

		return items.length === 1
			? items[0]
			: { from, items, to: this.at, type: 'sequence' };
	}

	private readItem(): RegexNode | undefined {
		const from = this.at;
		const char = this.text[from];

		if (this.hasComments && (/\s/u.test(char) || char === '#')) {
			const end = char === '#' ? this.text.indexOf('\n', from) : from + 1;

			this.at = end === -1 ? this.text.length : end;

			return char === '#'
				? { from, to: this.at, type: 'comment' }
				: undefined;
		}

		if (char === '(') return this.readGroup();
		if (char === '[') return this.readClass();
		if (char === '\\') return this.readEscape(false);
		if (char === '.') {
			this.at += 1;

			return {
				from,
				isNegated: false,
				kind: 'any',
				to: this.at,
				type: 'shorthand',
			};
		}
		if (char === '^' || char === '$') {
			this.at += 1;
			if (char === '$' && this.isIcu) this.notes.add('endBeforeBreak');

			return {
				from,
				kind: char === '^' ? 'start' : 'end',
				to: this.at,
				type: 'anchor',
			};
		}

		const brace = QUANTIFIER.exec(this.text.slice(from, from + 24));

		if ('*+?'.includes(char) || brace) {
			this.at += brace ? brace[0].length : 1;
			this.fail('nothingToRepeat', from);

			return undefined;
		}
		// JavaScript takes a brace alone as itself, without the option `u`
		if (
			(char === '{' || (char === '}' && !this.isIcu)) &&
			(this.isIcu || this.flags.includes('u'))
		) {
			this.at += 1;
			this.fail('badRepeat', from);

			return undefined;
		}

		return {
			char: this.take(),
			from,
			isEscaped: false,
			to: this.at,
			type: 'char',
		};
	}

	private readQuantifiers(item: RegexNode): RegexNode {
		let node = item;

		for (;;) {
			const from = this.at;
			const char = this.text[from];
			const brace =
				char === '{'
					? QUANTIFIER.exec(this.text.slice(from, from + 24))
					: null;

			if (!brace && !(char && '*+?'.includes(char))) return node;

			this.at += brace ? brace[0].length : 1;

			const min = brace
				? Number(brace.groups!.min)
				: char === '+'
					? 1
					: 0;
			const max = brace
				? brace.groups!.range
					? brace.groups!.max
						? Number(brace.groups!.max)
						: Infinity
					: min
				: char === '?'
					? 1
					: Infinity;
			let mode: QuantifierNode['mode'] = 'greedy';

			if (this.sees('?')) {
				this.at += 1;
				mode = 'lazy';
			} else if (this.sees('+')) {
				this.at += 1;
				mode = 'possessive';
				if (!this.isIcu) this.fail('notHere', this.at - 1);
			}

			if (max < min) this.fail('badRepeat', from);
			if (
				node.type === 'anchor' ||
				node.type === 'quantifier' ||
				node.type === 'comment'
			)
				this.fail('nothingToRepeat', from);

			node = {
				child: node,
				from: node.from,
				max,
				min,
				mode,
				sign: { from, to: this.at },
				to: this.at,
				type: 'quantifier',
			};
		}
	}

	private readGroup(): RegexNode {
		const from = this.at;

		this.at += 1;

		if (this.sees('?#')) {
			const end = this.text.indexOf(')', this.at);

			this.at = end === -1 ? this.text.length : end + 1;
			if (end === -1) this.fail('openGroup', from, from + 1);
			if (!this.isIcu) this.fail('notHere', from);

			return { from, to: this.at, type: 'comment' };
		}

		const [sign, known] = AHEADS.find(([one]) => this.sees(one)) ?? [];
		let kind: GroupKind = known ?? 'capture';
		let index: number | undefined;
		let name: string | undefined;
		let flags: string | undefined;

		if (sign) {
			this.at += sign.length;
			if (kind === 'atomic' && !this.isIcu) this.fail('notHere', from);
		} else if (this.sees('?<')) {
			const start = this.at + 2;
			const end = this.text.indexOf('>', start);

			name = this.text.slice(start, end === -1 ? start : end);
			this.at = end === -1 ? start : end + 1;
			this.groups += 1;
			index = this.groups;

			if (!(this.isIcu ? ICU_NAME : NAME).test(name))
				this.fail('badName', start, this.at);
			else if ([...this.names.values()].includes(name))
				this.fail('sameName', start, this.at - 1);

			this.names.set(index, name);
		} else if (this.sees('?')) {
			const options = /^\?(?<flags>[a-z]*(?:-[a-z]+)?)(?<end>[):])/u.exec(
				this.text.slice(this.at, this.at + 24),
			);

			kind = 'flags';
			if (options) {
				flags = options.groups!.flags;
				this.at += options[0].length;

				// `(?i)` is of what follows it in its group
				if (options.groups!.end === ')') {
					if (!this.isIcu) this.fail('notHere', from);
					if (this.isIcu && flags.split('-')[0].includes('x'))
						this.hasComments = true;

					return {
						child: {
							from: this.at,
							items: [],
							to: this.at,
							type: 'sequence',
						},
						flags,
						from,
						kind,
						to: this.at,
						type: 'group',
					};
				}
			} else {
				this.at += 1;
				this.fail('nothingToRepeat', this.at - 1);
			}
		} else {
			this.groups += 1;
			index = this.groups;
		}

		const hadComments = this.hasComments;
		const child = this.readOptions();

		this.hasComments = hadComments;

		if (this.sees(')')) this.at += 1;
		else this.fail('openGroup', from, from + 1);

		return {
			child,
			flags,
			from,
			index,
			kind,
			name,
			to: this.at,
			type: 'group',
		};
	}

	private readClass(): ClassNode {
		const from = this.at;
		const items: ClassNode['items'] = [];

		this.at += 1;

		const isNegated = this.sees('^');

		if (isNegated) this.at += 1;

		let isFirst = true;

		while (this.at < this.text.length) {
			// ICU takes one that is first as itself; in JavaScript it closes an empty class
			if (this.sees(']') && !(isFirst && this.isIcu)) break;

			const start = this.at;

			isFirst = false;

			if (this.isIcu && this.sees('[:')) {
				const end = this.text.indexOf(':]', start);

				if (end !== -1) {
					const said = this.text.slice(start + 2, end);

					this.at = end + 2;
					items.push({
						from: start,
						isNegated: said.startsWith('^'),
						kind: 'property',
						name: said.replace('^', ''),
						to: this.at,
						type: 'shorthand',
					});
					continue;
				}
			}
			if (this.isIcu && this.sees('[')) {
				items.push(this.readClass());
				continue;
			}
			if (this.isIcu && (this.sees('&&') || this.sees('--'))) {
				this.at += 2;
				continue;
			}
			if (
				this.isIcu &&
				this.hasComments &&
				/\s/u.test(this.text[start])
			) {
				this.at += 1;
				continue;
			}

			const one = this.readClassItem();

			if (!one) continue;

			if (
				one.type === 'char' &&
				this.sees('-') &&
				this.text[this.at + 1] !== undefined &&
				this.text[this.at + 1] !== ']' &&
				!(this.isIcu && this.text[this.at + 1] === '-')
			) {
				const dash = this.at;

				this.at += 1;

				const last = this.readClassItem();

				if (last?.type === 'char') {
					if (last.char.codePointAt(0)! < one.char.codePointAt(0)!)
						this.fail('badRange', start);

					items.push({
						first: one.char,
						from: start,
						last: last.char,
						to: this.at,
						type: 'range',
					});
				} else {
					// `[a-\d]`: three things, one after the other
					items.push(one, {
						char: '-',
						from: dash,
						isEscaped: false,
						to: dash + 1,
						type: 'char',
					});
					if (last) items.push(last);
				}
			} else items.push(one);
		}

		if (this.sees(']')) this.at += 1;
		else this.fail('openClass', from, from + 1);

		return { from, isNegated, items, to: this.at, type: 'class' };
	}

	private readClassItem(): CharNode | ShorthandNode | undefined {
		const from = this.at;

		if (this.sees('\\'))
			return this.readEscape(true) as
				CharNode | ShorthandNode | undefined;

		return {
			char: this.take(),
			from,
			isEscaped: false,
			to: this.at,
			type: 'char',
		};
	}

	/** What a `\` and what follows it stand for. */
	private readEscape(isInClass: boolean): RegexNode | undefined {
		const from = this.at;

		this.at += 1;

		if (this.at >= this.text.length) {
			this.fail('endEscape', from);

			return undefined;
		}

		const letter = this.take();
		const lower = letter.toLowerCase();
		const isStrict = this.flags.includes('u');
		const char = (value: string): CharNode => ({
			char: value,
			from,
			isEscaped: true,
			to: this.at,
			type: 'char',
		});
		const kind =
			SHORTHANDS[lower] ??
			(this.isIcu ? ICU_SHORTHANDS[lower] : undefined);

		if (kind) {
			if (this.isIcu && kind !== 'horizontal' && kind !== 'vertical')
				this.notes.add('unicodeKinds');

			return {
				from,
				isNegated: letter !== lower,
				kind,
				to: this.at,
				type: 'shorthand',
			};
		}

		if (lower === 'p' && (this.isIcu || isStrict)) {
			const name = /^\{(?<name>[^}]*)\}/u.exec(this.text.slice(this.at));

			if (!name) {
				this.fail('badEscape', from);

				return undefined;
			}

			this.at += name[0].length;

			return {
				from,
				isNegated: letter === 'P',
				kind: 'property',
				name: name.groups!.name,
				to: this.at,
				type: 'shorthand',
			};
		}

		if (!isInClass) {
			if (lower === 'b') {
				if (this.isIcu) this.notes.add('unicodeKinds');

				return {
					from,
					kind: letter === 'b' ? 'boundary' : 'notBoundary',
					to: this.at,
					type: 'anchor',
				};
			}
			if (this.isIcu && letter in ICU_ANCHORS)
				return {
					from,
					kind: ICU_ANCHORS[letter],
					to: this.at,
					type: 'anchor',
				};
			if (this.isIcu && (letter === 'R' || letter === 'X'))
				return {
					from,
					isNegated: false,
					kind: letter === 'R' ? 'break' : 'any',
					to: this.at,
					type: 'shorthand',
				};
			if (this.isIcu && letter === 'Q') {
				const end = this.text.indexOf(String.raw`\E`, this.at);
				const last = end === -1 ? this.text.length : end;
				const items: RegexNode[] = [];

				while (this.at < last) {
					const start = this.at;

					items.push({
						char: this.take(),
						from: start,
						isEscaped: false,
						to: this.at,
						type: 'char',
					});
				}

				this.at = end === -1 ? last : end + 2;

				return { from, items, to: this.at, type: 'sequence' };
			}
			if (letter === 'k') {
				const name = /^<(?<name>[^>]*)>/u.exec(
					this.text.slice(this.at),
				);

				if (name) {
					this.at += name[0].length;

					const target = name.groups!.name;

					this.references.push({ from, to: this.at, target });

					return { from, to: this.at, target, type: 'reference' };
				}

				if (this.isIcu || isStrict) this.fail('badEscape', from);

				return char('k');
			}

			const figures = /^[1-9]\d*/u.exec(this.text.slice(this.at - 1));

			if (figures) {
				this.at += figures[0].length - 1;

				const target = Number(figures[0]);

				this.references.push({ from, to: this.at, target });

				return { from, to: this.at, target, type: 'reference' };
			}
		} else if (letter === 'b' && !this.isIcu) return char('\b');

		if (letter === '0') return char('\0');
		if (letter in CONTROLS) return char(CONTROLS[letter]);
		if (letter === 'c' && /[a-z]/iu.test(this.text[this.at] ?? ''))
			return char(String.fromCodePoint(this.take().codePointAt(0)! % 32));
		if (this.isIcu && letter === 'a') return char('\u0007');
		if (this.isIcu && letter === 'e') return char('\u001B');

		const code = this.readCode(letter);

		if (code !== undefined) return char(String.fromCodePoint(code));
		// a letter that means nothing: an error for the strict ones, itself for the others
		if (
			/[a-z]/iu.test(letter) ||
			(isStrict && !SYNTAX.test(letter) && !(isInClass && letter === '-'))
		) {
			if (this.isIcu || isStrict) this.fail('badEscape', from);
			else this.notes.add('silentEscape');
		}

		return char(letter);
	}

	/** The character a code in hexadecimal names: `\x41`, `\u0041`, `\u{1F600}`. */
	private readCode(letter: string) {
		const rest = this.text.slice(this.at, this.at + 12);
		const found = {
			U: this.isIcu ? /^(?<code>[\da-f]{8})/iu : undefined,
			u: this.flags.includes('u')
				? /^(?:(?<code>[\da-f]{4})|\{(?<long>[\da-f]{1,6})\})/iu
				: /^(?<code>[\da-f]{4})/iu,
			x: this.isIcu
				? /^(?:(?<code>[\da-f]{2})|\{(?<long>[\da-f]{1,6})\})/iu
				: /^(?<code>[\da-f]{2})/iu,
		}[letter]?.exec(rest);

		if (!found) return undefined;

		this.at += found[0].length;

		const code = Number.parseInt(
			found.groups!.code ?? found.groups!.long,
			16,
		);

		return code > 0x10_ff_ff ? undefined : code;
	}
}

/**
 * Reads an expression by its parts. One that is wrong is read as far as it can be, with
 * all that is wrong in it.
 *
 * @param pattern - the expression
 * @param engine - the engine it is for
 * @param flags - its options
 *
 * @returns its parts, and what is wrong
 */
export const parseRegex = (
	pattern: string,
	engine: RegexEngine,
	flags = '',
): ParsedRegex => {
	const reader = new Reader(pattern, engine, flags);
	const root = reader.readAll();
	const { errors, groups, names, notes } = reader;

	return {
		errors: errors.toSorted((one, other) => one.from - other.from),
		groups,
		names,
		notes,
		root,
	};
};

/**
 * The parts a part is made of.
 *
 * @param node - the part
 *
 * @returns the ones inside it, in their order
 */
export const partsOf = (node: RegexNode): readonly RegexNode[] => {
	if (node.type === 'alternation') return node.options;
	if (node.type === 'sequence') return node.items;
	if (node.type === 'group' || node.type === 'quantifier')
		return [node.child];

	return [];
};
