/*
 * Reads the JSX a page of MDX is written with. It only reads: what a page says is
 * never run, so an expression is worth something only when it is a plain value.
 */

/** What an attribute of a tag has: a text, nothing (`open`), or an expression. */
export type JsxValue = true | { code: string } | string;

export interface JsxTag {
	/** Where the tag ends in the text it was read from. */
	end: number;
	isSelfClosed: boolean;
	/** Empty for a fragment (`<>`). */
	name: string;
	props: Record<string, JsxValue>;
}

const QUOTES = new Set(['"', "'", '`']);

/**
 * Where what a brace opens is closed, past the braces inside it and inside its texts.
 *
 * @param text - the text
 * @param at - where the brace is
 *
 * @returns where the closing brace is; -1 when there is none
 */
export const closingBrace = (text: string, at: number) => {
	let depth = 0;
	let quote = '';

	for (let index = at; index < text.length; index += 1) {
		const char = text.charAt(index);

		if (quote) {
			if (char === '\\') index += 1;
			else if (char === quote) quote = '';
		} else if (text.startsWith('/*', index)) {
			const end = text.indexOf('*/', index + 2);

			if (end === -1) return -1;

			index = end + 1;
		} else if (QUOTES.has(char)) quote = char;
		else if (char === '{') depth += 1;
		else if (char === '}') {
			depth -= 1;
			if (depth === 0) return index;
		}
	}

	return -1;
};

const SPACE = /\s*/uy;
const NAME = /[$a-z_][\w$\-.:]*/iuy;

/** What an expression finds from a place of the text, and only there. */
const matchAt = (expression: RegExp, text: string, at: number) => {
	expression.lastIndex = at;

	return expression.exec(text)?.[0] ?? '';
};

/** Reads the value of an attribute, from what follows its `=`. */
const readValue = (
	text: string,
	at: number,
): { end: number; value: JsxValue } | undefined => {
	const mark = text.charAt(at);
	const isCode = mark === '{';

	if (!isCode && mark !== '"' && mark !== "'") return undefined;

	const close = isCode ? closingBrace(text, at) : text.indexOf(mark, at + 1);

	if (close === -1) return undefined;

	const inside = text.slice(at + 1, close);

	return { end: close + 1, value: isCode ? { code: inside.trim() } : inside };
};

/**
 * Reads the tag that opens at the start of a text.
 *
 * @param text - the text
 *
 * @returns the tag; nothing when there is none, or it is not whole
 */
export const readTag = (text: string): JsxTag | undefined => {
	if (!text.startsWith('<')) return undefined;
	if (text.startsWith('<>'))
		return { end: 2, isSelfClosed: false, name: '', props: {} };

	const name = matchAt(NAME, text, 1);
	const props: Record<string, JsxValue> = {};
	let at = 1 + name.length;

	if (!name) return undefined;

	while (at < text.length) {
		const space = matchAt(SPACE, text, at).length;

		at += space;
		if (text.startsWith('/>', at))
			return { end: at + 2, isSelfClosed: true, name, props };
		if (text.startsWith('>', at))
			return { end: at + 1, isSelfClosed: false, name, props };

		// `{...props}`: what it brings is not known
		if (text.startsWith('{', at)) {
			const close = closingBrace(text, at);

			if (close === -1) return undefined;

			at = close + 1;
			continue;
		}

		const key = matchAt(NAME, text, at);

		if (!key || space === 0) return undefined;

		at += key.length;
		if (!text.startsWith('=', at)) {
			props[key] = true;
			continue;
		}

		const read = readValue(text, at + 1);

		if (!read) return undefined;

		props[key] = read.value;
		at = read.end;
	}

	return undefined;
};

export interface JsxElement extends JsxTag {
	/** What is between its two tags. */
	inside: string;
	/** All of it, as it is written. */
	raw: string;
}

/** What may have a tag written in it that is not one: a span of code; and the tags. */
const PIECES = /^ {0,3}(?:`{3,}|~{3,})|`[^\n`]+`|<\/?[\w$\-.:]*/gmu;

/**
 * Reads the element a text starts with, up to the tag that closes it.
 *
 * @param text - the text
 *
 * @returns the element; nothing when there is none, or it is not closed
 */
export const readElement = (text: string): JsxElement | undefined => {
	const tag = readTag(text);

	if (!tag) return undefined;
	if (tag.isSelfClosed)
		return { ...tag, inside: '', raw: text.slice(0, tag.end) };

	let depth = 1;
	let fence = '';

	for (const { 0: piece, index } of text.slice(tag.end).matchAll(PIECES)) {
		const at = tag.end + index;
		const mark = /^ {0,3}(?=`{3}|~{3})/u.test(piece) ? piece.trim() : '';

		// what is in a block of code is its text
		if (mark && (!fence || mark.startsWith(fence)))
			fence = fence ? '' : mark;
		if (fence || mark) continue;

		if (
			piece === `</${tag.name}` &&
			text.charAt(at + piece.length) === '>'
		) {
			depth -= 1;
			if (depth === 0) {
				const end = at + piece.length + 1;

				return {
					...tag,
					end,
					inside: text.slice(tag.end, at),
					raw: text.slice(0, end),
				};
			}
		} else if (
			piece === `<${tag.name}` &&
			readTag(text.slice(at))?.isSelfClosed === false
		)
			depth += 1;
	}

	return undefined;
};

/** The plain values a page knows by their name. */
export type JsxScope = Readonly<Record<string, string>>;

/**
 * What an expression is worth, when it is a plain value: a text, a number, or a name
 * the page gave one to.
 *
 * @param code - the expression, without its braces
 * @param scope - the names the page has
 *
 * @returns its text; nothing when it would have to be run
 */
export const valueOf = (code: string, scope: JsxScope): string | undefined => {
	const text = code.trim();
	const mark = text.charAt(0);

	// a comment says nothing
	if (/^(?:\/\*(?:[^*]|\*(?!\/))*\*\/\s*)*$/u.test(text)) return '';
	if (QUOTES.has(mark)) {
		const inside = text.slice(1, -1);

		return text.length > 1 &&
			text.endsWith(mark) &&
			!inside.includes(mark) &&
			!inside.includes('\\') &&
			!(mark === '`' && inside.includes('${'))
			? inside
			: undefined;
	}
	if (/^-?\d+(?:\.\d+)?$/u.test(text)) return text;

	const name = text.replace(/^props\./u, '');

	return Object.hasOwn(scope, name) ? scope[name] : undefined;
};
