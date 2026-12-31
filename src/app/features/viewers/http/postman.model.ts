import {
	type FormField,
	writeForm,
	writeGraphql,
	writeMultipart,
} from './http-body.model.ts';
import { oneLine } from './http.model.ts';
import { type NewRequest, writeRequest } from './http-write.model.ts';

/*
 * A collection of Postman (v2.0 and v2.1) as a `.http` file. It is read as what it is:
 * something of another program, that may lack anything.
 */

type Plain = Partial<Record<string, unknown>>;

const isObject = (value: unknown): value is Plain =>
	typeof value === 'object' && value !== null && !Array.isArray(value);
const objectOf = (value: unknown): Plain => (isObject(value) ? value : {});
const listOf = (value: unknown): Plain[] =>
	Array.isArray(value) ? value.filter(isObject) : [];
const textOf = (value: unknown): string =>
	typeof value === 'string'
		? value
		: typeof value === 'number' || typeof value === 'boolean'
			? String(value)
			: '';

/** A request of a collection, as it is said there. */
export interface PostmanRequest extends Required<NewRequest> {
	folders: string[];
}

type Header = readonly [name: string, value: string];

/** The values of a kind of authentication: a list in v2.1, an object in v2.0. */
const authValues = (auth: Plain, kind: string) => {
	const held = auth[kind];

	return Array.isArray(held)
		? Object.fromEntries(
				listOf(held).map(({ key, value }) => [
					textOf(key),
					textOf(value),
				]),
			)
		: Object.fromEntries(
				Object.entries(objectOf(held)).map(([key, value]) => [
					key,
					textOf(value),
				]),
			);
};

const authHeader = (auth: Plain): Header | null => {
	const kind = textOf(auth.type);
	const values = authValues(auth, kind) as Partial<Record<string, string>>;

	if (kind === 'bearer')
		return ['Authorization', `Bearer ${values.token ?? ''}`];
	if (kind === 'basic')
		return [
			'Authorization',
			`Basic ${values.username ?? ''}:${values.password ?? ''}`,
		];
	if (kind === 'apikey' && values.in !== 'query')
		return [values.key || 'X-API-Key', values.value ?? ''];

	return null;
};

/** An address that is only said by its parts. */
const partsUrl = (held: Plain) => {
	const joined = (value: unknown, by: string) =>
		Array.isArray(value)
			? value
					.map((part) => textOf(isObject(part) ? part.value : part))
					.join(by)
			: textOf(value);
	const host = joined(held.host, '.');
	const path = joined(held.path, '/').replace(/^\//u, '');
	const port = textOf(held.port);
	const query = listOf(held.query)
		.filter(({ disabled }) => disabled !== true)
		.map(({ key, value }) => `${textOf(key)}=${textOf(value)}`)
		.join('&');
	const scheme = textOf(held.protocol).split(':', 1).join('');

	return [
		scheme && host ? `${scheme}://` : '',
		host,
		port && `:${port}`,
		path && `/${path}`,
		query && `?${query}`,
	].join('');
};

const readUrl = (value: unknown) => {
	if (typeof value === 'string') return { off: [] as string[], url: value };

	const held = objectOf(value);
	const off = listOf(held.query)
		.filter(({ disabled }) => disabled === true)
		.map(({ key, value: own }) => `${textOf(key)}=${textOf(own)}`);
	let url = textOf(held.raw) || partsUrl(held);

	// `/users/:id` takes the value the collection has for it
	for (const { key, value: own } of listOf(held.variable)) {
		const name = textOf(key);

		if (name)
			url = url.replace(
				new RegExp(
					String.raw`/:${name.replaceAll(/[^\w-]/gu, '.')}(?=/|\?|$)`,
					'u',
				),
				() => ['/', textOf(own) || `{{${name}}}`].join(''),
			);
	}

	// what is off is in the address as well
	if (off.length > 0) {
		const [base = '', query = ''] = url.split('?');
		const on = query
			.split('&')
			.filter((part) => part !== '' && !off.includes(part));

		url = on.length > 0 ? `${base}?${on.join('&')}` : base;
	}

	return { off, url };
};

const fieldsOf = (value: unknown): FormField[] =>
	listOf(value)
		.filter(({ disabled }) => disabled !== true)
		.map(({ contentType, key, src, type, value: own }) => ({
			...(textOf(contentType) ? { type: textOf(contentType) } : {}),
			isFile: type === 'file',
			name: textOf(key),
			value:
				type === 'file'
					? textOf(Array.isArray(src) ? src[0] : src)
					: textOf(own),
		}));

const LANGUAGES: Readonly<Partial<Record<string, string>>> = {
	html: 'text/html',
	json: 'application/json',
	xml: 'application/xml',
};

const readRequestBody = (
	body: Plain,
): { text: string | null; type?: string } => {
	const mode = textOf(body.mode);

	if (body.disabled === true) return { text: null };
	if (mode === 'urlencoded')
		return {
			text: writeForm(fieldsOf(body.urlencoded)),
			type: 'application/x-www-form-urlencoded',
		};
	if (mode === 'formdata')
		return {
			text: writeMultipart(fieldsOf(body.formdata)),
			type: 'multipart/form-data; boundary=vektora-form',
		};
	if (mode === 'graphql') {
		const { query, variables } = objectOf(body.graphql);

		return {
			type: 'application/json',
			text: writeGraphql({
				query: textOf(query),
				variables: textOf(variables),
			}),
		};
	}
	if (mode === 'file')
		return { text: `< ${textOf(objectOf(body.file).src)}` };

	const raw = textOf(body.raw);
	const language = textOf(objectOf(objectOf(body.options).raw).language);

	return raw === ''
		? { text: null }
		: { text: raw, type: LANGUAGES[language] };
};

const scriptOf = (item: Plain, kind: string) =>
	listOf(item.event)
		.filter(({ listen }) => listen === kind)
		.map(({ script }) => {
			const { exec } = objectOf(script);

			return Array.isArray(exec)
				? exec.map(textOf).join('\n')
				: textOf(exec);
		})
		.filter((script) => script.trim() !== '')
		.join('\n');

/**
 * Makes a `.http` file out of a collection: its variables, and each request with its
 * headers, its body, its authentication and its scripts. The folders go in the titles.
 *
 * @param text - the file of the collection
 *
 * @returns the name of the collection, its text and how many requests it has; nothing
 * when it is not one
 */
export const fromPostman = (
	text: string,
): {
	count: number;
	name: string;
	requests: PostmanRequest[];
	/** The folders with a script of their own, which is not in the text. */
	scripted: string[];
	text: string;
} | null => {
	let read: unknown;

	try {
		read = JSON.parse(text);
	} catch {
		return null;
	}

	// what is downloaded with the API comes inside another object
	const root = objectOf(objectOf(read).collection ?? read);

	if (!Array.isArray(root.item)) return null;

	const requests: PostmanRequest[] = [];
	const scripted: string[] = [];

	const visit = (items: Plain[], path: string[], auth: Plain) => {
		for (const item of items) {
			const name = textOf(item.name).replaceAll(/\s+/gu, ' ').trim();

			if (Array.isArray(item.item)) {
				// it runs around each of the requests in it: a file has no place for it
				if (
					scriptOf(item, 'test').trim() ||
					scriptOf(item, 'prerequest').trim()
				)
					scripted.push([...path, name].join(' / '));
				visit(
					listOf(item.item),
					[...path, name],
					isObject(item.auth) ? item.auth : auth,
				);

				continue;
			}

			const request =
				typeof item.request === 'string'
					? { url: item.request }
					: objectOf(item.request);
			const headers = listOf(request.header).map(
				({ disabled, key, value }) => ({
					isOff: disabled === true,
					name: textOf(key),
					value: textOf(value),
				}),
			);
			const { off, url } = readUrl(request.url);
			const body = readRequestBody(objectOf(request.body));
			const own = authHeader(
				isObject(request.auth) ? request.auth : auth,
			);
			const has = (wanted: string) =>
				headers.some(
					(header) =>
						!header.isOff &&
						header.name.toLowerCase() === wanted.toLowerCase(),
				);

			if (own && !has(own[0]))
				headers.unshift({ isOff: false, name: own[0], value: own[1] });
			if (body.type && !has('content-type'))
				headers.push({
					isOff: false,
					name: 'Content-Type',
					value: body.type,
				});

			requests.push({
				after: scriptOf(item, 'test'),
				before: scriptOf(item, 'prerequest'),
				body: body.text,
				folders: path.filter(Boolean),
				headers,
				method: textOf(request.method) || 'GET',
				offParams: off,
				title: name,
				url,
			});
		}
	};

	visit(listOf(root.item), [], objectOf(root.auth));

	const variables = listOf(root.variable)
		.filter(({ key }) => /^[\w\-.]+$/u.test(textOf(key)))
		.map(({ key, value }) => `@${textOf(key)} = ${oneLine(textOf(value))}`);

	return {
		count: requests.length,
		name: textOf(objectOf(root.info).name) || 'collection',
		requests,
		scripted,
		text: [
			...(variables.length > 0 ? [variables.join('\n')] : []),
			...requests.map(({ folders, title, ...request }) =>
				writeRequest({
					...request,
					title: [...folders, title].filter(Boolean).join(' / '),
				}),
			),
		]
			.join('\n\n')
			.concat('\n'),
	};
};
