import {
	type Param,
	paramsOf,
	setHeader,
	setParams,
} from '../../viewers/http/http-edit.model.ts';
import {
	type HttpEntry,
	linesOf,
	oneLine,
	parseHttpFile,
} from '../../viewers/http/http.model.ts';

/*
 * The rows of a request beyond their name and value: what each is for, their order, and
 * all of them as a text. What a row is for is a comment of the request (`# @note header
 * Accept: what it is`), which other programs that read these files leave alone.
 */

export type RowKind = 'header' | 'param';

const NOTE =
	/^(?:#|\/\/)\s*@note\s+(?<kind>header|param)\s+(?<name>[^\s:][^:]*):\s(?<note>.*)$/u;

const linesOfRequest = ({ line, place }: HttpEntry): [number, number] => [
	place.start === -1 ? line - 1 : place.start,
	place.gap === -1 ? place.to : place.gap,
];

/**
 * What the rows of a request are for.
 *
 * @param text - the file
 * @param entry - the request
 * @param kind - its headers or its parameters
 *
 * @returns what each is for, by its name
 */
export const notesOf = (
	text: string,
	entry: HttpEntry,
	kind: RowKind,
): ReadonlyMap<string, string> => {
	const [from, to] = linesOfRequest(entry);

	return new Map(
		linesOf(text)
			.slice(from, to)
			.flatMap((line) => {
				const read = NOTE.exec(line.trim())?.groups;

				return read?.kind === kind && read.name && read.note
					? [[read.name, read.note] as const]
					: [];
			}),
	);
};

const edited = (
	text: string,
	index: number,
	change: (lines: string[], entry: HttpEntry) => void,
) => {
	const entry = parseHttpFile(text).requests[index];

	if (!entry) return text;

	const lines = linesOf(text);

	change(lines, entry);

	return lines.join(text.includes('\r\n') ? '\r\n' : '\n');
};

/**
 * Says what a row of a request is for; with nothing said, its comment goes away.
 *
 * @param text - the file
 * @param index - the place of the request in it
 * @param row - the row
 * @param row.kind - whether it is a header or a parameter
 * @param row.name - its name
 * @param note - what it is for
 *
 * @returns the file
 */
export const setNote = (
	text: string,
	index: number,
	{ kind, name }: { kind: RowKind; name: string },
	note: string,
) =>
	edited(text, index, (lines, entry) => {
		const [from, to] = linesOfRequest(entry);
		const at = lines.slice(from, to).findIndex((line) => {
			const read = NOTE.exec(line.trim())?.groups;

			return read?.kind === kind && read.name === name;
		});
		const line = `# @note ${kind} ${name}: ${oneLine(note).trim()}`;

		if (at !== -1)
			lines.splice(from + at, 1, ...(note.trim() ? [line] : []));
		// over the line of the method: what says something of the request goes there
		else if (note.trim()) lines.splice(entry.line - 1, 0, line);
	});

/**
 * Puts the headers of a request in another order. What is between them stays where it is.
 *
 * @param text - the file
 * @param index - the place of the request in it
 * @param order - the place each one had, in the order they go now
 *
 * @returns the file
 */
export const orderHeaders = (
	text: string,
	index: number,
	order: readonly number[],
) =>
	edited(text, index, (lines, { headers }) => {
		const written = headers.map(({ line }) => lines[line] ?? '');

		for (const [at, from] of order.entries()) {
			const held = headers[at];

			if (held) lines[held.line] = written[from] ?? '';
		}
	});

/**
 * Rows as a text, one to a line: `name: value`, and `#` before the ones that are off.
 *
 * @param rows - the rows
 *
 * @returns the text
 */
export const rowsText = (rows: readonly Param[]) =>
	rows
		.map(({ isOff, name, value }) =>
			`${isOff ? '# ' : ''}${name}: ${value}`.trimEnd(),
		)
		.join('\n');

/**
 * Reads rows out of a text that was typed or pasted: `name: value` or `name=value`.
 *
 * @param text - the text
 *
 * @returns the rows
 */
export const readRows = (text: string): Param[] =>
	linesOf(text).flatMap((raw) => {
		const isOff = /^\s*(?:#|\/\/)/u.test(raw);
		const line = raw.replace(/^\s*(?:#|\/\/)\s*/u, '').trim();
		const colon = line.indexOf(':');
		const equals = line.indexOf('=');
		// the first one parts them: the other may be in the value
		const cut =
			colon === -1 || (equals !== -1 && equals < colon) ? equals : colon;
		const name = (cut === -1 ? line : line.slice(0, cut)).trim();

		return name === ''
			? []
			: [
					{
						isOff,
						name,
						value: cut === -1 ? '' : line.slice(cut + 1).trim(),
					},
				];
	});

/**
 * Gives a request other rows instead of the ones it has.
 *
 * @param text - the file
 * @param index - the place of the request in it
 * @param kind - its headers or its parameters
 * @param rows - the rows
 *
 * @returns the file
 */
export const setRows = (
	text: string,
	index: number,
	kind: RowKind,
	rows: readonly Param[],
) => {
	if (kind === 'param') return setParams(text, index, rows);

	const held = parseHttpFile(text).requests[index]?.headers.length ?? 0;
	let next = text;

	for (const [at, row] of rows.entries())
		next = setHeader(next, index, at, row);
	// from the last one: taking one away moves the ones after it
	for (let at = held - 1; at >= rows.length; at -= 1)
		next = setHeader(next, index, at, null);

	return next;
};

/**
 * The rows of a request, whichever they are.
 *
 * @param entry - the request
 * @param kind - its headers or its parameters
 *
 * @returns the rows
 */
export const rowsOfRequest = (entry: HttpEntry, kind: RowKind): Param[] =>
	kind === 'param'
		? paramsOf(entry)
		: entry.headers.map(({ isOff, name, value }) => ({
				isOff,
				name,
				value,
			}));
