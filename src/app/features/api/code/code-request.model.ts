import {
	authOf,
	bodyModeOf,
	readForm,
} from '../../viewers/http/http-body.model.ts';
import { type HttpEntry, linesOf } from '../../viewers/http/http.model.ts';
import { type WholeRequest } from '../auth/whole.model.ts';

/** A part of a text: what is written, or a secret, by its name. */
export type Piece = string | { secret: string };

/** A text of a request with its secrets apart: no piece has the value of one. */
export type Text = readonly Piece[];

export interface CodeField {
	name: Text;
	value: Text;
}

/** A part of a form with files. The value of one that is a file is its path. */
export interface CodePart extends CodeField {
	/** What the file is called where it is sent; empty for a part that is none. */
	fileName: string;
	isFile: boolean;
	/** What the part says it is; empty when it does not. */
	type: string;
}

export type CodeBody =
	| { fields: CodeField[]; kind: 'form' }
	| { kind: 'file'; path: Text }
	| { kind: 'multipart'; parts: CodePart[] }
	| { kind: 'none' }
	| { kind: 'text'; text: Text };

/** A request as a program is written for it: its variables in, its secrets apart. */
export interface CodeRequest {
	body: CodeBody;
	follow: boolean;
	/** The headers that are on, without the ones of `user` and of the form. */
	headers: CodeField[];
	method: string;
	timeoutMs: number | null;
	url: Text;
	/** Who asks, when it goes as `Basic`; the program encodes it. */
	user: { name: Text; password: Text } | null;
}

/** What a request has that its program does not do, for the person to be told. */
export type CodeWarning =
	/** Digest, or a signature of AWS: they are worked out as the request is sent. */
	| 'auth'
	/** Lines `< file` among others in a body: they are left as they are written. */
	| 'fileLines'
	/** A body in a GET or a HEAD, that `fetch` refuses. */
	| 'getBody'
	/** Parts of a form with a type or a name of their own, that PowerShell cannot say. */
	| 'partDetails';

const NAMED = /\{\{(?<name>[^{}]*)\}\}/gu;
/**
 * Only a name a secret may have is one: it is written in a program as it is, where any
 * other text could say something else.
 */
const SECRET = /\{\{\s*secret:\s*(?<name>[A-Z][0-9A-Z_]{0,63})\s*\}\}/gu;
const FILE_LINE = /^<\s+(?<found>\S.*)$/u;
const DEPTH = 10;

/** Headers a client of HTTP writes by itself. */
const OWN = new Set(['connection', 'content-length', 'transfer-encoding']);

/**
 * Puts the variables of a text in. One may stand for others, or for a secret; what names
 * itself, or nothing there is, stays as it is written.
 *
 * @param text - the text
 * @param variables - what each name stands for
 *
 * @returns the text
 */
export const fillVariables = (
	text: string,
	variables: Readonly<Partial<Record<string, string>>>,
) => {
	let filled = text;

	for (let depth = 0; depth < DEPTH; depth += 1) {
		const next = filled.replaceAll(NAMED, (whole: string, name: string) =>
			Object.hasOwn(variables, name.trim())
				? (variables[name.trim()] ?? whole)
				: whole,
		);

		// one that stands for itself many times over would never end
		if (next === filled || next.length > 1_000_000) break;

		filled = next;
	}

	return filled;
};

/**
 * Sets the secrets of a text apart.
 *
 * @param text - the text, with its variables in
 *
 * @returns its pieces
 */
export const piecesOf = (text: string): Text => {
	const pieces: Piece[] = [];
	const whole = text.toWellFormed();
	let from = 0;

	for (const match of whole.matchAll(SECRET)) {
		if (match.index > from) pieces.push(whole.slice(from, match.index));

		pieces.push({ secret: match.groups?.name ?? '' });
		from = match.index + match[0].length;
	}

	if (from < whole.length) pieces.push(whole.slice(from));

	return pieces;
};

/**
 * The text of some pieces that have no secret.
 *
 * @param text - the pieces
 *
 * @returns the text; a secret in it goes by its name between braces
 */
export const plainOf = (text: Text) =>
	text
		.map((piece) =>
			typeof piece === 'string' ? piece : `{{secret:${piece.secret}}}`,
		)
		.join('');

/** What cannot be in an address as it is, leaving a name between braces alone. */
const tidyUrl = (url: string) =>
	url
		.split(/(?<name>\{\{[^{}]*\}\})/u)
		.map((part) =>
			part.startsWith('{{')
				? part
				: part.replaceAll(/[^\w!#$%&'()*+,\-./:;=?@[\]~]+/gu, (found) =>
						encodeURIComponent(found),
					),
		)
		.join('');

const found = (text: string, pattern: RegExp) =>
	pattern.exec(text)?.groups?.found;

const readPart = (lines: readonly string[]): CodePart => {
	const gap = lines.findIndex((line) => line.trim() === '');
	const head = lines.slice(0, gap === -1 ? undefined : gap).join('\n');
	const value = gap === -1 ? '' : lines.slice(gap + 1).join('\n');
	const path = found(value.trim(), FILE_LINE);

	return {
		isFile: path !== undefined,
		name: piecesOf(found(head, /;\s*name="(?<found>[^"]*)"/iu) ?? ''),
		type: (found(head, /^content-type:(?<found>.+)$/imu) ?? '').trim(),
		value: piecesOf(path ?? value),
		fileName:
			found(head, /;\s*filename="(?<found>[^"]*)"/iu) ??
			path?.split(/[/\\]/u).at(-1) ??
			'',
	};
};

const readParts = (body: string): CodePart[] => {
	const lines = linesOf(body);
	const mark = lines[0]?.trim() ?? '';
	const parts: string[][] = [];

	if (!mark.startsWith('--')) return [];

	for (const line of lines) {
		if (line.trim() === `${mark}--`) break;
		if (line.trim() === mark) parts.push([]);
		else parts.at(-1)?.push(line);
	}

	return parts.map(readPart);
};

const readBody = (entry: HttpEntry): CodeBody => {
	const mode = bodyModeOf(entry);
	const body = entry.body ?? '';

	if (body === '') return { kind: 'none' };
	if (mode === 'multipart')
		return { kind: 'multipart', parts: readParts(body) };

	const path = body.includes('\n') ? undefined : found(body, FILE_LINE);

	if (path !== undefined) return { kind: 'file', path: piecesOf(path) };
	if (mode === 'form')
		return {
			kind: 'form',
			fields: readForm(body).map(({ name, value }) => ({
				name: piecesOf(name),
				value: piecesOf(value),
			})),
		};

	return { kind: 'text', text: piecesOf(body) };
};

/** The header with a token of OAuth 2, by its name: who uses the program has it. */
const tokenHeader = ({ auth, entry }: WholeRequest): HttpEntry['headers'] =>
	auth?.kind === 'oauth2'
		? [
				...entry.headers,
				{
					isOff: false,
					line: -1,
					name: 'Authorization',
					value: `Bearer {{${auth.name}}}`,
				},
			]
		: entry.headers;

/**
 * Reads a request to write a program for it.
 *
 * @param whole - the request, with what its file gives it
 * @param variables - what each `{{name}}` stands for
 *
 * @returns what it does, with its variables in and its secrets by their names
 */
export const readCodeRequest = (
	whole: WholeRequest,
	variables: Readonly<Partial<Record<string, string>>>,
): CodeRequest => {
	const { entry } = whole;
	const filled: HttpEntry = {
		...entry,
		body: entry.body === null ? null : fillVariables(entry.body, variables),
		headers: tokenHeader(whole)
			.filter(({ isOff, name }) => !isOff && name !== '')
			.map((header) => ({
				...header,
				name: fillVariables(header.name, variables),
				value: fillVariables(header.value, variables),
			})),
	};
	const body = readBody(filled);
	const auth = authOf(filled);
	// one that is encoded, or a secret whole, goes as it is written
	const isPair =
		auth.kind === 'basic' &&
		(auth.value !== '' || /[ :]$/u.test(auth.name) || auth.name === '');
	const hasOwnType = body.kind === 'multipart' || body.kind === 'form';

	return {
		body,
		follow: entry.follow,
		method: entry.method,
		timeoutMs: entry.timeoutMs,
		url: piecesOf(tidyUrl(fillVariables(entry.url, variables).trim())),
		headers: filled.headers
			.filter(({ name }) => {
				const lower = name.toLowerCase();

				return !(
					OWN.has(lower) ||
					(isPair && lower === 'authorization') ||
					(hasOwnType && lower === 'content-type')
				);
			})
			.map(({ name, value }) => ({
				name: piecesOf(name),
				value: piecesOf(value),
			})),
		user: isPair
			? { name: piecesOf(auth.name), password: piecesOf(auth.value) }
			: null,
	};
};

/**
 * What a part of a form says of itself: its name, and the one of its file.
 *
 * @param part - the part
 *
 * @returns the value of its `Content-Disposition`
 */
export const dispositionOf = ({ fileName, name }: CodePart): Text => {
	const file =
		fileName === ''
			? ''
			: `; filename="${fileName.replaceAll('"', '%22')}"`;

	return ['form-data; name="', ...name, `"${file}`];
};

/**
 * What goes before the value of a part of a form, for a language that writes it whole.
 *
 * @param part - the part
 *
 * @returns its headers and the empty line after them
 */
export const headOf = (part: CodePart): Text => {
	const disposition = dispositionOf(part);
	const type = part.type === '' ? '' : `Content-Type: ${part.type}\r\n`;

	return [
		'Content-Disposition: form-data; name="',
		...disposition.slice(1, -1),
		`${String(disposition.at(-1))}\r\n${type}\r\n`,
	];
};

/** Every text of a request that may name something. */
const textsOf = ({ body, headers, url, user }: CodeRequest): Text[] => [
	url,
	...(user ? [user.name, user.password] : []),
	...headers.map(({ value }) => value),
	...(body.kind === 'form'
		? body.fields.flatMap(({ name, value }) => [name, value])
		: []),
	...(body.kind === 'multipart'
		? body.parts.flatMap(({ name, value }) => [name, value])
		: []),
	...(body.kind === 'text' ? [body.text] : []),
	...(body.kind === 'file' ? [body.path] : []),
];

/**
 * The secrets a request needs, by their names.
 *
 * @param request - the request
 *
 * @returns their names, each once
 */
export const secretsIn = (request: CodeRequest) => [
	...new Set(
		textsOf(request).flatMap((text) =>
			text.flatMap((piece) =>
				typeof piece === 'string' ? [] : [piece.secret],
			),
		),
	),
];

/**
 * The names in a request that stand for nothing known: they are left in its program
 * between braces, for who uses it to fill in.
 *
 * @param request - the request
 *
 * @returns the names, each once
 */
export const unknownIn = (request: CodeRequest) => [
	...new Set(
		textsOf(request).flatMap((text) =>
			text.flatMap((piece) =>
				typeof piece === 'string'
					? [...piece.matchAll(NAMED)].map((match) =>
							(match.groups?.name ?? '').trim(),
						)
					: [],
			),
		),
	),
];

/**
 * Whether a body has lines `< file` among others.
 *
 * @param body - the body
 *
 * @returns whether it has
 */
export const hasFileLines = (body: CodeBody) =>
	body.kind === 'text' &&
	plainOf(body.text)
		.split('\n')
		.some((line) => FILE_LINE.test(line));

/**
 * Joins the pieces of a text that are written one after the other.
 *
 * @param text - the pieces
 *
 * @returns the text, with a secret between each two pieces of it
 */
export const joined = (text: Text): Text => {
	const pieces: Piece[] = [];

	for (const piece of text) {
		const last = pieces.at(-1);

		if (typeof piece === 'string' && typeof last === 'string')
			pieces[pieces.length - 1] = last + piece;
		else if (piece !== '') pieces.push(piece);
	}

	return pieces;
};

/** How a language writes what it says. */
export interface Dialect {
	/** What joins two texts. */
	join: string;
	/** The value of a variable of the environment. */
	env: (name: string) => string;
	/** A text between its quotes. */
	quote: (text: string) => string;
}

/**
 * Makes the writer of the texts of a language: what is written between quotes, and each
 * secret as the variable of the environment that has its name.
 *
 * @param dialect - how the language writes them
 *
 * @returns the writer. A text of several lines goes on as many when it is told how far
 * in they are
 */
export const writerOf =
	({ env, join, quote }: Dialect) =>
	(text: Text, indent?: string) => {
		if (text.length === 0) return quote('');

		const lines: string[][] = [[]];
		const pieces = joined(text).flatMap((piece) =>
			typeof piece === 'string' && indent !== undefined
				? piece.split(/(?<=\n)/u)
				: [piece],
		);

		for (const piece of pieces) {
			const isText = typeof piece === 'string';

			lines.at(-1)?.push(isText ? quote(piece) : env(piece.secret));
			if (isText && indent !== undefined && piece.endsWith('\n'))
				lines.push([]);
		}

		return lines
			.filter((line) => line.length > 0)
			.map((line) => line.join(` ${join} `))
			.join(`\n${indent ?? ''}${join} `);
	};

/**
 * Writes a letter as the four digits of its place, as most languages do.
 *
 * @param letter - the letter
 *
 * @returns the escape
 */
export const unicodeEscape = (letter: string) =>
	String.raw`\u${(letter.codePointAt(0) ?? 0).toString(16).padStart(4, '0')}`;

/** What some language takes for the end of a line, or does not show. */
export const HIDDEN = /[\p{Cc}\u2028\u2029]/gu;

/**
 * A text between double quotes, as JSON, C#, Go, Python and JavaScript read it.
 *
 * @param text - the text
 *
 * @returns it, with its quotes
 */
export const quoteAsJson = (text: string) =>
	JSON.stringify(text).replaceAll(HIDDEN, unicodeEscape);
