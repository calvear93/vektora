/*
 * What is known of a DBML text without its parser: where a name, a text between quotes, a
 * comment or a list of settings begins and ends. It is what lets one part of the text be
 * changed and the rest stay as the person wrote it.
 */

/** A part of a text: its first character, and the one after its last. */
export type Span = readonly [from: number, to: number];

/** What takes the place of a part of a text. */
export interface TextChange {
	from: number;
	insert: string;
	to: number;
}

/** One of the settings between square brackets: `not null`, `note: 'x'`. */
export interface Setting {
	key: string;
	span: Span;
	/** As it is written; empty for one that is only said, as `pk`. */
	value: string;
}

/** The settings of something, with their brackets. */
export interface Settings {
	items: Setting[];
	span: Span;
}

const FENCE = '```';
const LONG_TEXT = "'''";

const NAME = /"(?:[^"\\]|\\.)*"|[\p{L}\p{N}_]+/uy;

const matchAt = (pattern: RegExp, text: string, at: number) => {
	pattern.lastIndex = at;

	return pattern.exec(text)?.[0];
};

const after = (text: string, mark: string, from: number) => {
	for (let at = from; at < text.length; at += 1) {
		if (text[at] === '\\') at += 1;
		else if (text.startsWith(mark, at)) return at + mark.length;
	}

	return text.length;
};

/**
 * Where what is at a place of a text ends: a comment, a text between quotes or a piece of
 * code goes whole, anything else a character at a time.
 *
 * @param text - the text
 * @param at - the place
 *
 * @returns the place after it
 */
export const pastOne = (text: string, at: number) => {
	if (text.startsWith('//', at)) {
		const end = text.indexOf('\n', at);

		return end === -1 ? text.length : end;
	}
	if (text.startsWith('/*', at)) {
		const end = text.indexOf('*/', at + 2);

		return end === -1 ? text.length : end + 2;
	}
	if (text.startsWith(FENCE, at)) {
		// what is in it is code of another language: a `\` is only a `\`
		const end = text.indexOf(FENCE, at + 3);

		return end === -1 ? text.length : end + 3;
	}
	if (text.startsWith(LONG_TEXT, at)) return after(text, LONG_TEXT, at + 3);

	const mark = text[at] ?? '';

	return `'"\``.includes(mark) && mark !== ''
		? after(text, mark, at + 1)
		: at + 1;
};

/**
 * The next place of a text with something written: neither room nor a comment.
 *
 * @param text - the text
 * @param from - where it is looked from
 *
 * @returns the place; the end of the text when there is nothing
 */
export const nextWritten = (text: string, from: number) => {
	let at = from;

	while (
		at < text.length &&
		(/\s/u.test(text[at] ?? '') || /^\/[*/]/u.test(text.slice(at, at + 2)))
	)
		at = pastOne(text, at);

	return at;
};

/**
 * Where what is opened at a place is closed.
 *
 * @param text - the text
 * @param open - the place of a `{`, a `[` or a `(`
 *
 * @returns the place after what closes it; the end of the text when nothing does
 */
export const pastClose = (text: string, open: number) => {
	let depth = 0;

	for (let at = open; at < text.length; at = pastOne(text, at)) {
		if ('{[('.includes(text[at] ?? ' ')) depth += 1;
		else if ('}])'.includes(text[at] ?? ' ')) depth -= 1;

		if (depth === 0) return at + 1;
	}

	return text.length;
};

/** A name without its quotes. */
export const bare = (written: string) =>
	written.startsWith('"')
		? written.slice(1, -1).replaceAll(/\\(?<sign>.)/gu, '$<sign>')
		: written;

/**
 * A name as it is written: between quotes when it has more than plain letters.
 *
 * @param name - the name
 *
 * @returns how it is written
 */
export const quoteName = (name: string) =>
	/^[A-Z_a-z]\w*$/u.test(name)
		? name
		: ['', name.replaceAll(/["\\]/gu, String.raw`\$&`), ''].join('"');

/** A name with the one of its schema, as they are written. */
export const quotePath = (parts: readonly string[]) =>
	parts.map((part) => quoteName(part)).join('.');

/** A text between quotes: three of them when it has several lines. */
export const quoteText = (text: string) => {
	const escaped = text
		.replaceAll('\\', '\\\\')
		.replaceAll("'", String.raw`\'`);

	return text.includes('\n') ? `'''${escaped}'''` : `'${escaped}'`;
};

/** What a value says, without the quotes it is written between. */
export const unquote = (written: string) => {
	const long = /^'''(?<one>[\s\S]*)'''$/u.exec(written);
	const short =
		long ?? /^(?:'(?<one>[\s\S]*)'|"(?<other>[\s\S]*)")$/u.exec(written);

	return short
		? (short.groups?.one ?? short.groups?.other ?? '').replaceAll(
				/\\(?<sign>["'\\])/gu,
				'$<sign>',
			)
		: written;
};

/**
 * Reads a name that may go after others with dots between: `schema.table`.
 *
 * @param text - the text
 * @param from - where it begins
 *
 * @returns its parts and where it is; nothing when there is no name there
 */
export const nameAt = (text: string, from: number) => {
	const parts: string[] = [];
	const spans: Span[] = [];
	let at = from;

	for (;;) {
		const written = matchAt(NAME, text, at);

		if (written === undefined) break;

		parts.push(bare(written));
		spans.push([at, at + written.length]);
		at += written.length;

		if (text[at] !== '.') break;

		at += 1;
	}

	const last = spans.at(-1);

	return last && { parts, spans, span: [from, last[1]] as Span };
};

/**
 * Reads the settings between the square brackets at a place.
 *
 * @param text - the text
 * @param open - the place of the `[`
 *
 * @returns each of them, in order
 */
export const settingsAt = (text: string, open: number): Settings => {
	const end = pastClose(text, open);
	const items: Setting[] = [];
	let from = open + 1;

	const add = (to: number) => {
		const start = nextWritten(text, from);
		const written = text.slice(start, to).trimEnd();

		from = to + 1;

		if (start >= to || written === '') return;

		// `not null`, or `default: 'a'`: what is before the first mark is its name
		const mark = written.indexOf(':');
		const name = mark === -1 ? '' : written.slice(0, mark).trim();
		const isPair = /^[\s\w]+$/u.test(name);
		const key = isPair ? name : written;
		const value = isPair ? written.slice(mark + 1).trimStart() : '';

		items.push({
			key: key.toLowerCase().replaceAll(/\s+/gu, ' '),
			span: [start, start + written.length],
			value,
		});
	};

	for (let at = open + 1; at < end - 1;) {
		if (text[at] === ',') add(at);

		at = '[({'.includes(text[at] ?? ' ')
			? pastClose(text, at)
			: pastOne(text, at);
	}
	add(end - 1);

	return { items, span: [open, end] };
};

/** What a list says: `[a, "b c"]`, or a text with commas. */
export const listIn = (written: string) => {
	const text = written.startsWith('[')
		? written.slice(1, -1)
		: unquote(written);

	return (text.match(/"(?:[^"\\]|\\.)*"(?:\.[^,]*)?|[^,]+/gu) ?? [])
		.map((one) => one.trim())
		.filter((one) => one !== '');
};
