import { type RegexEngine } from './regex.model.ts';
import { type Span } from './regex.parse.ts';

/** A place where an expression matched. */
export interface RegexMatch extends Span {
	/** Where each group is, the first one first; nothing for one that took no part. */
	groups: ReadonlyArray<Span | null>;
}

/** What an engine is asked. */
export interface RegexAsk {
	/** Texts that only have to be told whether they match. */
	cases: readonly string[];
	/** Letters of the options, `g` for all the matches. */
	flags: string;
	pattern: string;
	text: string;
}

/** What an engine answers. */
export type RegexAnswer =
	| {
			kind: 'done';
			cases: readonly boolean[];
			/** Whether there were more matches than are told. */
			isCut: boolean;
			matches: readonly RegexMatch[];
			/** How long it took, in milliseconds. */
			ms: number;
	  }
	| { kind: 'error'; message: string; at?: number }
	/** It took too long, and was stopped. */
	| { kind: 'late' };

/** The most matches that are told. */
export const MOST_MATCHES = 2000;

/** How long an expression may take, in milliseconds. */
export const TIME_LIMIT = 1000;

/**
 * Runs an expression in the engine of JavaScript. It goes on for as long as it takes: who
 * cannot wait runs it in a worker (`runInWorker`).
 *
 * @param ask - the expression and the texts
 *
 * @returns what it found
 */
export const runRegex = ({
	cases,
	flags,
	pattern,
	text,
}: RegexAsk): RegexAnswer => {
	const start = performance.now();
	let regex: RegExp;

	try {
		// `g` goes from one to the next, and `d` tells where each group is
		regex = new RegExp(pattern, `${flags.replace('g', '')}dg`);
	} catch (error) {
		return {
			kind: 'error',
			// `Invalid regular expression: /a(/: Unterminated group`: the end is what it says
			message: (error as Error).message.replace(
				/^Invalid regular expression: (?:\/.*\/[a-z]*: )?/su,
				'',
			),
		};
	}

	const most = flags.includes('g') ? MOST_MATCHES : 1;
	const matches: RegexMatch[] = [];
	let isCut = false;

	for (const { indices } of text.matchAll(regex)) {
		if (matches.length === most) {
			isCut = most > 1;
			break;
		}

		const [whole, ...groups] = indices!;
		const [from, to] = whole!;

		matches.push({
			from,
			groups: groups.map((group) =>
				group ? { from: group[0], to: group[1] } : null,
			),
			to,
		});
	}

	return {
		cases: cases.map((one) => {
			regex.lastIndex = 0;

			return regex.test(one);
		}),
		isCut,
		kind: 'done',
		matches,
		ms: performance.now() - start,
	};
};

const cut = (text: string, span: Span | null | undefined) =>
	span ? text.slice(span.from, span.to) : '';

/** What a replacement is made with. */
interface ReplaceWith {
	engine: RegexEngine;
	/** The name of each group that has one, by its number. */
	names: ReadonlyMap<number, string>;
	replacement: string;
}

const numberOf = (names: ReadonlyMap<number, string>, name: string) =>
	[...names].find(([, one]) => one === name)?.[0];

/** What `$` stands for in JavaScript. */
const JS_PARTS = /\$(?:(?<sign>[$&'`])|(?<figures>\d{1,2})|<(?<name>[^>]*)>)/gu;

const expandJs = (
	text: string,
	match: RegexMatch,
	{ names, replacement }: ReplaceWith,
) =>
	replacement.replaceAll(JS_PARTS, (whole, ...found) => {
		const { figures, name, sign } = found.at(-1) as Record<
			string,
			string | undefined
		>;

		if (sign)
			return {
				$: '$',
				'&': cut(text, match),
				"'": text.slice(match.to),
				'`': text.slice(0, match.from),
			}[sign]!;
		if (name !== undefined) {
			if (names.size === 0) return whole;

			const index = numberOf(names, name);

			return index === undefined
				? ''
				: cut(text, match.groups[index - 1]);
		}

		// `$12` is the twelfth group when there is one, and the first and a 2 when not
		const two = Number(figures);

		if (two > 0 && two <= match.groups.length)
			return cut(text, match.groups[two - 1]);

		const one = Number(figures![0]);

		return figures!.length === 2 && one > 0 && one <= match.groups.length
			? cut(text, match.groups[one - 1]) + figures![1]
			: whole;
	});

/** What `$` and a backslash stand for in ICU; nothing when it is wrong. */
const expandIcu = (
	text: string,
	match: RegexMatch,
	{ names, replacement }: ReplaceWith,
) => {
	let made = '';

	for (let at = 0; at < replacement.length; at += 1) {
		const char = replacement[at];

		if (char === '\\') {
			at += 1;
			made += replacement[at] ?? '';
		} else if (char === '$') {
			const rest = replacement.slice(at + 1);
			const name = /^\{(?<name>[^}]*)\}/u.exec(rest);

			if (name) {
				const index = numberOf(names, name.groups!.name);

				if (index === undefined) return undefined;

				made += cut(text, match.groups[index - 1]);
				at += name[0].length;
				continue;
			}

			// as many figures as name a group that is there
			let figures = /^\d+/u.exec(rest)?.[0] ?? '';

			while (figures.length > 1 && Number(figures) > match.groups.length)
				figures = figures.slice(0, -1);

			if (!figures || Number(figures) > match.groups.length)
				return undefined;

			made +=
				Number(figures) === 0
					? cut(text, match)
					: cut(text, match.groups[Number(figures) - 1]);
			at += figures.length;
		} else made += char;
	}

	return made;
};

/**
 * A text with each match written again.
 *
 * @param text - the text
 * @param matches - where it matched
 * @param by - what each is replaced by, and how it is read
 *
 * @returns the text; nothing when the replacement is wrong
 */
export const replaceMatches = (
	text: string,
	matches: readonly RegexMatch[],
	by: ReplaceWith,
) => {
	const expand = by.engine === 'icu' ? expandIcu : expandJs;
	const made: string[] = [];
	let at = 0;

	for (const match of matches) {
		const written = expand(text, match, by);

		if (written === undefined) return undefined;

		made.push(text.slice(at, match.from), written);
		at = match.to;
	}

	return made.join('') + text.slice(at);
};

/**
 * The pieces of a text between its matches. What a group took is a piece too, as both
 * engines do.
 *
 * @param text - the text
 * @param matches - where it matched
 *
 * @returns the pieces, in their order
 */
export const splitByMatches = (
	text: string,
	matches: readonly RegexMatch[],
) => {
	const pieces: string[] = [];
	let at = 0;

	for (const { from, groups, to } of matches) {
		// one with nothing in it does not cut at an edge
		if (from === to && (from === 0 || from === text.length || from === at))
			continue;

		pieces.push(
			text.slice(at, from),
			...groups.map((group) => cut(text, group)),
		);
		at = to;
	}

	return [...pieces, text.slice(at)];
};
