import {
	addRequest,
	removeRequest,
	requestText,
} from '../../viewers/http/http-edit.model.ts';
import { linesOf, parseHttpFile } from '../../viewers/http/http.model.ts';

/**
 * Writes a request in a file before another one, or at its end.
 *
 * @param text - the file
 * @param request - the text of the request, from its `###`
 * @param before - the place of the one it goes before; past the last one, the end
 *
 * @returns the file
 */
export const insertRequest = (
	text: string,
	request: string,
	before: number,
) => {
	const next = parseHttpFile(text).requests[before];

	if (!next) return addRequest(text, request);

	const lines = linesOf(text);
	const { start, title } = next.place;
	const own = [...request.trim().split('\n'), ''];

	// the first of a file may have no `###`: it needs one once it is not the first
	if (title === -1) lines.splice(start, 0, ...own, '###');
	else lines.splice(title, 0, ...own);

	return lines.join(text.includes('\r\n') ? '\r\n' : '\n');
};

/** Where the request of a place is after a change; nothing when it was taken away. */
export type Places = (index: number) => number | null;

/**
 * Where the requests are once one is taken away.
 *
 * @param at - its place
 *
 * @returns what tells the place of each
 */
export const placesRemoved =
	(at: number): Places =>
	(index) => {
		if (index === at) return null;

		return index > at ? index - 1 : index;
	};

/**
 * Where the requests are once another one comes before one of them.
 *
 * @param at - the place it takes
 *
 * @returns what tells the place of each
 */
export const placesInserted =
	(at: number): Places =>
	(index) =>
		index >= at ? index + 1 : index;

/**
 * Where the requests are once one of them moves.
 *
 * @param from - its place
 * @param before - the place of the one it goes before, as they were
 *
 * @returns what tells the place of each
 */
export const placesMoved = (from: number, before: number): Places => {
	const to = before > from ? before - 1 : before;

	return (index) => {
		if (index === from) return to;

		const left = index > from ? index - 1 : index;

		return left >= to ? left + 1 : left;
	};
};

/**
 * Moves a request to another place of its file.
 *
 * @param text - the file
 * @param from - its place
 * @param before - the place of the one it goes before, as they are now; past the last
 * one, the end
 *
 * @returns the file; the same when it does not move
 */
export const moveRequest = (text: string, from: number, before: number) => {
	if (before === from || before === from + 1) return text;

	const own = requestText(text, from);

	return own === ''
		? text
		: insertRequest(
				removeRequest(text, from),
				own,
				before > from ? before - 1 : before,
			);
};
