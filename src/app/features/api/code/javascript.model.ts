import {
	type CodeRequest,
	HIDDEN,
	joined,
	type Text,
	unicodeEscape,
} from './code-request.model.ts';

const env = (name: string) => `process.env.${name}`;

/** A text as JavaScript has it: between quotes, or as a template when it needs one. */
const write = (given: Text) => {
	const text = joined(given);
	const [first] = text;

	if (text.length === 1 && typeof first === 'object')
		return env(first.secret);

	const isPlain = text.every(
		(piece) => typeof piece === 'string' && !piece.includes('\n'),
	);
	const escape = (piece: string) =>
		piece
			.replaceAll('\\', '\\\\')
			.replaceAll(
				isPlain ? "'" : /`|\$(?=\{|$)/gu,
				(found) => `\\${found}`,
			)
			.replaceAll(HIDDEN, (letter) =>
				letter === '\n' || letter === '\t'
					? letter
					: unicodeEscape(letter),
			);

	if (isPlain)
		return `'${text.map((piece) => escape(String(piece))).join('')}'`;

	return `\`${text
		.map((piece) =>
			typeof piece === 'string'
				? escape(piece)
				: `\${${env(piece.secret)}}`,
		)
		.join('')}\``;
};

const pair = (name: Text, value: Text) => {
	const [only] = name;
	const key = write(name);

	return `${
		name.length === 1 &&
		typeof only === 'string' &&
		/^[a-z]\w*$/iu.test(only)
			? only
			: key.startsWith("'")
				? key
				: `[${key}]`
	}: ${write(value)}`;
};

interface Parts {
	/** The lines before the request. */
	before: string[];
	/** What the request is given as its body; nothing with none. */
	body: string | null;
	imports: string[];
}

const bodyOf = ({ body }: CodeRequest): Parts => {
	if (body.kind === 'none') return { before: [], body: null, imports: [] };
	if (body.kind === 'text')
		return { before: [], body: write(body.text), imports: [] };
	if (body.kind === 'file')
		return {
			before: [],
			body: `await readFile(${write(body.path)})`,
			imports: ["import { readFile } from 'node:fs/promises';"],
		};
	if (body.kind === 'form')
		return {
			body: 'form',
			imports: [],
			before: [
				'const form = new URLSearchParams([',
				...body.fields.map(
					({ name, value }) => `\t[${write(name)}, ${write(value)}],`,
				),
				']);',
				'',
			],
		};

	return {
		body: 'form',
		before: [
			'const form = new FormData();',
			'',
			...body.parts.map(({ fileName, isFile, name, type, value }) => {
				const options =
					type === '' ? '' : `, { type: ${write([type])} }`;

				if (isFile)
					return `form.append(${write(name)}, await openAsBlob(${write(value)}${options}), ${write([fileName])});`;
				if (type !== '' || fileName !== '') {
					const called =
						fileName === '' ? '' : `, ${write([fileName])}`;

					return `form.append(${write(name)}, new Blob([${write(value)}]${options})${called});`;
				}

				return `form.append(${write(name)}, ${write(value)});`;
			}),
			'',
		],
		imports: body.parts.some(({ isFile }) => isFile)
			? ["import { openAsBlob } from 'node:fs';"]
			: [],
	};
};

const indented = (lines: readonly string[]) => lines.map((line) => `\t${line}`);

const block = (name: string, lines: readonly string[]) =>
	lines.length === 0 ? [] : [`${name}: {`, ...indented(lines), '},'];

const withImports = (imports: readonly string[], lines: readonly string[]) =>
	[...imports, ...(imports.length > 0 ? [''] : []), ...lines].join('\n');

/**
 * Writes a request with the `fetch` of JavaScript, for Node.
 *
 * @param request - the request
 *
 * @returns the program
 */
export const toFetch = (request: CodeRequest) => {
	const { before, body, imports } = bodyOf(request);
	const { headers, method, timeoutMs, url, user } = request;
	const basic: Text | null = user && [...user.name, ':', ...user.password];

	return withImports(imports, [
		...before,
		`const response = await fetch(${write(url)}, {`,
		...indented([
			`method: '${method}',`,
			...block('headers', [
				...(basic
					? [
							`Authorization: \`Basic \${Buffer.from(${write(basic)}).toString('base64')}\`,`,
						]
					: []),
				...headers.map(({ name, value }) => `${pair(name, value)},`),
			]),
			...(body === null ? [] : [`body: ${body},`]),
			// what is redirected is told and not followed, as it is here
			...(request.follow ? [] : ["redirect: 'manual',"]),
			...(timeoutMs === null
				? []
				: [`signal: AbortSignal.timeout(${timeoutMs}),`]),
		]),
		'});',
		'',
		'console.log(response.status, await response.text());',
		'',
	]);
};

/**
 * Writes a request with axios.
 *
 * @param request - the request
 *
 * @returns the program
 */
export const toAxios = (request: CodeRequest) => {
	const { before, body, imports } = bodyOf(request);
	const { follow, headers, method, timeoutMs, url, user } = request;

	return withImports(
		["import axios from 'axios';", ...imports],
		[
			...before,
			'const response = await axios({',
			...indented([
				`method: '${method}',`,
				`url: ${write(url)},`,
				...(user
					? block('auth', [
							`username: ${write(user.name)},`,
							`password: ${write(user.password)},`,
						])
					: []),
				...block(
					'headers',
					headers.map(({ name, value }) => `${pair(name, value)},`),
				),
				...(body === null ? [] : [`data: ${body},`]),
				...(follow ? [] : ['maxRedirects: 0,']),
				...(timeoutMs === null ? [] : [`timeout: ${timeoutMs},`]),
				// the answer as it comes, whatever its status
				"responseType: 'text',",
				'validateStatus: () => true,',
			]),
			'});',
			'',
			'console.log(response.status, response.data);',
			'',
		],
	);
};
