import { readJson as readLongJson } from '../../api/client/json-tree.model.ts';
import { putHeader, setBody } from './http-edit.model.ts';
import { headerOf, type HttpEntry, parseHttpFile } from './http.model.ts';

/** What the body of a request is, as the person edits it. */
export type BodyMode =
	| 'file'
	| 'form'
	| 'graphql'
	| 'json'
	| 'multipart'
	| 'none'
	| 'text'
	| 'xml';

export const BODY_MODES = [
	'none',
	'json',
	'form',
	'multipart',
	'graphql',
	'xml',
	'text',
	'file',
] as const satisfies readonly BodyMode[];

/** A field of a form. The value of one that is a file is its path. */
export interface FormField {
	name: string;
	value: string;
	isFile?: boolean;
	/** What its part says it is, in a form of parts. */
	type?: string;
}

export interface GraphqlBody {
	query: string;
	variables: string;
}

const BOUNDARY = 'vektora-form';
const FILE_LINE = /^<\s+(?<path>\S.*)$/u;

const TYPES: Partial<Record<BodyMode, string>> = {
	form: 'application/x-www-form-urlencoded',
	graphql: 'application/json',
	json: 'application/json',
	multipart: `multipart/form-data; boundary=${BOUNDARY}`,
	text: 'text/plain',
	xml: 'application/xml',
};

// a number longer than one holds is kept as it was written
const readJson = (text: string): unknown => readLongJson(text)?.value;

/**
 * The query of a GraphQL body.
 *
 * @param body - the body
 *
 * @returns its query and its variables; nothing when it is not one
 */
export const readGraphql = (body: string | null): GraphqlBody | null => {
	const value = readJson(body ?? '');

	if (typeof value !== 'object' || value === null || !('query' in value))
		return null;
	if (typeof value.query !== 'string') return null;

	const others = Object.keys(value).filter(
		(key) => !['operationName', 'query', 'variables'].includes(key),
	);

	if (others.length > 0) return null;

	const variables = 'variables' in value ? value.variables : undefined;

	return {
		query: value.query,
		variables:
			variables === undefined || variables === null
				? ''
				: typeof variables === 'string'
					? variables
					: JSON.stringify(variables, null, 2),
	};
};

/**
 * Writes a GraphQL body. Variables that are not JSON yet are kept as they are typed.
 *
 * @param graphql - the query and its variables
 * @param graphql.query - the query
 * @param graphql.variables - the variables, as JSON
 *
 * @returns the body
 */
export const writeGraphql = ({ query, variables }: GraphqlBody) =>
	JSON.stringify(
		{
			query,
			...(variables.trim() === ''
				? {}
				: { variables: readJson(variables) ?? variables }),
		},
		null,
		2,
	);

/**
 * What the body of a request is: what it says it is, and what it looks like.
 *
 * @param entry - the request
 *
 * @returns the way to edit it
 */
export const bodyModeOf = (entry: HttpEntry): BodyMode => {
	const type = (headerOf(entry, 'content-type') ?? '').toLowerCase();
	const body = entry.body ?? '';

	if (type.startsWith('multipart/')) return 'multipart';
	if (type.includes('x-www-form-urlencoded')) return 'form';
	if (body !== '' && !body.includes('\n') && FILE_LINE.test(body))
		return 'file';
	if (readGraphql(body)) return 'graphql';
	if (type.includes('json')) return 'json';
	if (type.includes('xml')) return 'xml';
	if (type !== '') return 'text';
	if (body === '') return 'none';
	if (/^[[{]/u.test(body)) return 'json';

	return body.startsWith('<') ? 'xml' : 'text';
};

const encodeField = (text: string) =>
	text
		.split(/(?<name>\{\{[^{}]*\}\})/u)
		.map((part) =>
			part.startsWith('{{')
				? part
				: encodeURIComponent(part).replaceAll('%20', '+'),
		)
		.join('');

const decodeField = (text: string) => {
	try {
		return decodeURIComponent(text.replaceAll('+', ' '));
	} catch {
		return text;
	}
};

/**
 * The fields of a form (`a=1&b=2`).
 *
 * @param body - the body
 *
 * @returns its fields
 */
export const readForm = (body: string | null): FormField[] =>
	(body ?? '')
		.split('\n')
		.map((line) => line.trim())
		.join('')
		.split('&')
		.filter((part) => part !== '')
		.map((part) => {
			const cut = part.indexOf('=');

			return {
				name: decodeField(cut === -1 ? part : part.slice(0, cut)),
				value: cut === -1 ? '' : decodeField(part.slice(cut + 1)),
			};
		});

/**
 * Writes the fields of a form.
 *
 * @param fields - its fields
 *
 * @returns the body
 */
export const writeForm = (fields: readonly FormField[]) =>
	fields
		.map(({ name, value }) => `${encodeField(name)}=${encodeField(value)}`)
		.join('&');

/**
 * The parts of a form with files.
 *
 * @param body - the body
 *
 * @returns its fields; the value of a file is its path
 */
export const readMultipart = (body: string | null): FormField[] => {
	const lines = (body ?? '').split('\n');
	const mark = lines[0]?.trim() ?? '';

	if (!mark.startsWith('--')) return [];

	const parts: string[][] = [];

	for (const line of lines) {
		if (line.trim() === `${mark}--`) break;
		if (line.trim() === mark) parts.push([]);
		else parts.at(-1)?.push(line);
	}

	return parts.map((part) => {
		const gap = part.findIndex((line) => line.trim() === '');
		const head = part.slice(0, gap === -1 ? undefined : gap).join('\n');
		const value = gap === -1 ? '' : part.slice(gap + 1).join('\n');
		const path = FILE_LINE.exec(value.trim())?.groups?.path;
		const type = /^content-type:\s*(?<type>\S.*)$/imu
			.exec(head)
			?.groups?.type?.trim();

		return {
			isFile: path !== undefined || /;\s*filename=/iu.test(head),
			name: /;\s*name="(?<name>[^"]*)"/iu.exec(head)?.groups?.name ?? '',
			value: path ?? value,
			...(type === undefined ? {} : { type }),
		};
	});
};

const quoted = (text: string) => text.replaceAll('"', '%22');

/**
 * Writes the parts of a form with files.
 *
 * @param fields - its fields
 * @param boundary - what goes between the parts
 *
 * @returns the body
 */
export const writeMultipart = (
	fields: readonly FormField[],
	boundary = BOUNDARY,
) =>
	[
		...fields.flatMap(({ isFile, name, type, value }) => [
			`--${boundary}`,
			`Content-Disposition: form-data; name="${quoted(name)}"${
				isFile
					? `; filename="${quoted(value.split(/[/\\]/u).at(-1) ?? '')}"`
					: ''
			}`,
			...(type ? [`Content-Type: ${type}`] : []),
			'',
			isFile ? `< ${value}` : value,
		]),
		`--${boundary}--`,
	].join('\n');

/**
 * What a request puts between the parts of its form.
 *
 * @param entry - the request
 *
 * @returns the boundary its header says, or the usual one
 */
export const boundaryOf = (entry: HttpEntry) =>
	/boundary="?(?<name>[^";]+)/iu.exec(headerOf(entry, 'content-type') ?? '')
		?.groups?.name ?? BOUNDARY;

/**
 * Makes the body of a request of another kind: its type is said in its header, and what
 * it had stays when it can be read as one.
 *
 * @param text - the file
 * @param index - the place of the request in it
 * @param mode - the kind
 *
 * @returns the file
 */
export const setBodyMode = (text: string, index: number, mode: BodyMode) => {
	const entry = parseHttpFile(text).requests[index];

	if (!entry || bodyModeOf(entry) === mode) return text;

	const was = bodyModeOf(entry);
	const fields = was === 'multipart' ? readMultipart(entry.body) : [];
	const written = {
		file: '< ./file',
		form: writeForm(fields),
		graphql: writeGraphql({ query: '{\n  \n}', variables: '' }),
		json: /^\s*[[{]/u.test(entry.body ?? '') ? entry.body : '{}',
		multipart: writeMultipart(was === 'form' ? readForm(entry.body) : []),
		none: null,
		text: entry.body,
		xml: entry.body?.trim().startsWith('<') ? entry.body : '<root />',
	}[mode];

	return setBody(
		putHeader(text, index, 'Content-Type', TYPES[mode] ?? null),
		index,
		written,
	);
};

const NAMED = /"(?:[^"\\]|\\.)*"|\{\{[^{}]*\}\}/gu;

/**
 * Sets JSON out on its lines. A `{{name}}` with no quotes, that is a number or a value
 * once it is sent, stays as it is.
 *
 * @param text - the JSON
 *
 * @returns it, set out, or what is wrong with it
 */
export const formatJson = (
	text: string,
): { error: string } | { text: string } => {
	const names: string[] = [];
	const plain = text.replaceAll(NAMED, (found) => {
		if (found.startsWith('"')) return found;

		names.push(found);

		return `"\u0000${names.length - 1}"`;
	});

	try {
		const escaped = plain.replaceAll('\u0000', '\\u0000');

		return {
			text: JSON.stringify(
				// the one that says what is wrong reads it when the other cannot
				(readLongJson(escaped) ?? { value: JSON.parse(escaped) }).value,
				null,
				2,
			).replaceAll(
				/"\\u0000(?<at>\d+)"/gu,
				(_whole, at: string) => names[Number(at)] ?? '',
			),
		};
	} catch (error) {
		return {
			error: error instanceof Error ? error.message : String(error),
		};
	}
};

/** How a request says who asks. */
export type AuthKind = 'basic' | 'bearer' | 'key' | 'none' | 'other';

export interface Auth {
	kind: AuthKind;
	/** The user, or the name of the header of a key. */
	name: string;
	/** The token, the password or the key. */
	value: string;
}

const KEY_HEADER = /^(?:x-)?(?:access-token|api-?key|auth-token)$/iu;

/** Cuts `user:password` where it is not between braces. */
const cutPair = (text: string) => {
	let depth = 0;

	for (const [at, letter] of [...text].entries()) {
		if (letter === '{') depth += 1;
		if (letter === '}') depth -= 1;
		if (depth === 0 && (letter === ':' || letter === ' ')) return at;
	}

	return -1;
};

/**
 * How a request says who asks, out of its headers.
 *
 * @param entry - the request
 *
 * @returns the kind and what it takes
 */
export const authOf = (entry: HttpEntry): Auth => {
	const said = headerOf(entry, 'authorization');
	const [scheme = ''] = (said ?? '').split(' ', 1);
	const given = (said ?? '').slice(scheme.length).trim();

	if (scheme.toLowerCase() === 'bearer')
		return { kind: 'bearer', name: '', value: given };

	if (scheme.toLowerCase() === 'basic') {
		const cut = cutPair(given);

		if (cut !== -1)
			return {
				kind: 'basic',
				name: given.slice(0, cut),
				value: given.slice(cut + 1).trimStart(),
			};

		// one that is encoded already is shown as it reads
		try {
			const [name = '', ...rest] = atob(given).split(':');

			return { kind: 'basic', name, value: rest.join(':') };
		} catch {
			return { kind: 'basic', name: given, value: '' };
		}
	}

	if (said !== undefined) return { kind: 'other', name: '', value: said };

	const key = entry.headers.find(
		({ isOff, name }) => !isOff && KEY_HEADER.test(name),
	);

	return key
		? { kind: 'key', name: key.name, value: key.value }
		: { kind: 'none', name: '', value: '' };
};

/**
 * Writes how a request says who asks, in its headers.
 *
 * @param text - the file
 * @param index - the place of the request in it
 * @param auth - the kind and what it takes
 *
 * @returns the file
 */
export const setAuth = (text: string, index: number, auth: Auth) => {
	const entry = parseHttpFile(text).requests[index];

	if (!entry) return text;

	const was = authOf(entry);
	let next = text;

	if (was.kind === 'key' && (auth.kind !== 'key' || was.name !== auth.name))
		next = putHeader(next, index, was.name, null);
	if (was.kind !== 'none' && was.kind !== 'key' && auth.kind !== was.kind)
		next = putHeader(next, index, 'Authorization', null);

	if (auth.kind === 'bearer')
		return putHeader(next, index, 'Authorization', `Bearer ${auth.value}`);
	if (auth.kind === 'basic')
		return putHeader(
			next,
			index,
			'Authorization',
			`Basic ${auth.name}:${auth.value}`,
		);
	if (auth.kind === 'other')
		return putHeader(next, index, 'Authorization', auth.value);
	if (auth.kind === 'key')
		return putHeader(next, index, auth.name || 'X-API-Key', auth.value);

	return next;
};
