import {
	authOf,
	bodyModeOf,
	readForm,
	readMultipart,
} from '../../viewers/http/http-body.model.ts';
import { paramsOf, slugFor } from '../../viewers/http/http-edit.model.ts';
import {
	headerOf,
	type HttpEntry,
	isLiveMethod,
} from '../../viewers/http/http.model.ts';
import { type WholeRequest, wholeRequest } from '../auth/whole.model.ts';
import { fillVariables } from '../code/code-request.model.ts';
import {
	isCredentialName,
	isKeyHeader,
	SecretKeeper,
} from '../import/credentials.model.ts';
import {
	type Exported,
	type ExportSource,
	lossesOf,
	type Lost,
	type MergedRequest,
	mergeSources,
	pathOf,
} from './merge.model.ts';

type Variables = Readonly<Record<string, string>>;

interface Parameter {
	in: 'cookie' | 'header' | 'path' | 'query';
	name: string;
	schema: { type: string };
	example?: string;
	required?: boolean;
}

/** What is said of who asks: never with what. */
interface Security {
	name: string;
	scheme: Record<string, string>;
}

/** An example of a value: none when it is not known, or is one that is not to be told. */
const exampleOf = (
	name: string,
	value: string,
	variables: Variables,
): { example?: string } => {
	const filled = fillVariables(value, variables);

	return filled === '' || filled.includes('{{') || isCredentialName(name)
		? {}
		: { example: filled };
};

/** Where a request goes: its server, and its path from there. */
const splitAddress = (url: string, variables: Variables) => {
	const [address = ''] = url.split(/[#?]/u, 1);
	const named = /^\{\{[^{}]+\}\}/u.exec(address);
	const base = named ? fillVariables(named[0], variables) : '';

	// the variable that says where the API is, is the server
	if (named && /^https?:\/\/[^{}]+$/iu.test(base))
		return {
			path: address.slice(named[0].length),
			server: base
				.replace(/(?<=^https?:\/\/)[^/]*@/iu, '')
				.replace(/\/$/u, ''),
		};

	const origin = /^https?:\/\/[^/]+/iu.exec(address);
	// who asks may be said before the host: that is not told
	const server = (origin ? fillVariables(origin[0], variables) : '').replace(
		/(?<=^https?:\/\/)[^/]*@/iu,
		'',
	);

	return {
		path: address.slice(origin?.[0].length ?? named?.[0].length ?? 0),
		server: server.includes('{{') ? '' : server,
	};
};

const NAMED = /\{\{(?<name>[^{}]*)\}\}/gu;

/** What a name of a path is called: a secret and a value of each time by what they are. */
const plainName = (name = '') =>
	name.trim().replace(/^(?:secret:|\$)/u, '') || 'value';

/** Whether a header says who asks, by its name or by what is in it. */
const isSecret = (name: string, value: string, variables: Variables) =>
	isCredentialName(name) ||
	isKeyHeader(name) ||
	name.trim().toLowerCase() === 'proxy-authorization' ||
	fillVariables(value, variables).includes('{{secret:');

/** The names of what a `Cookie` has: each value may be a session. */
const readCookies = (value: string, isOff: boolean) =>
	value
		.split(';')
		.map((pair) => pair.split('=', 1).join('').trim())
		.filter((name) => name !== '')
		.map((name): Parameter => ({
			in: 'cookie',
			name,
			...(isOff ? {} : { required: true }),
			schema: { type: 'string' },
		}));

const readHeaders = (entry: HttpEntry, variables: Variables) => {
	const parameters: Parameter[] = [];
	const security: Security[] = [];

	for (const { isOff, name, value } of entry.headers) {
		const lower = name.toLowerCase();

		// these are said in other places, or are not to be said
		if (['accept', 'authorization', 'content-type'].includes(lower))
			continue;
		if (lower === 'cookie') {
			parameters.push(...readCookies(value, isOff));
		} else if (!isOff && isSecret(name, value, variables))
			security.push({
				name: name.replaceAll(/[^\w\-.]/gu, '-'),
				scheme: { in: 'header', name, type: 'apiKey' },
			});
		else
			parameters.push({
				in: 'header',
				name,
				...(isOff ? {} : { required: true }),
				schema: { type: 'string' },
				...exampleOf(name, value, variables),
			});
	}

	return { parameters, security };
};

const readSecurity = ({ auth, entry }: WholeRequest): Security[] => {
	const { kind } = authOf(entry);

	if (auth?.kind === 'digest')
		return [
			{ name: 'digestAuth', scheme: { scheme: 'digest', type: 'http' } },
		];
	// how it is got is of the settings of the app; what is sent is a bearer
	if (auth?.kind === 'oauth2')
		return [
			{ name: 'bearerAuth', scheme: { scheme: 'bearer', type: 'http' } },
		];

	if (kind === 'bearer' || kind === 'basic')
		return [
			{ name: `${kind}Auth`, scheme: { scheme: kind, type: 'http' } },
		];

	return kind === 'other'
		? [
				{
					name: 'Authorization',
					scheme: {
						in: 'header',
						name: 'Authorization',
						type: 'apiKey',
					},
				},
			]
		: [];
};

const fieldsBody = (
	fields: ReadonlyArray<{ name: string; value: string; isFile?: boolean }>,
	variables: Variables,
) => {
	const read = fields.map(({ isFile, name, value }) => ({
		example: exampleOf(name, value, variables).example ?? '',
		isFile,
		name,
	}));

	return {
		// a file is only said to be one
		example: Object.fromEntries(
			read.map(({ example, isFile, name }) => [
				name,
				isFile ? '' : example,
			]),
		),
		schema: {
			type: 'object',
			properties: Object.fromEntries(
				read.map(({ isFile, name }) => [
					name,
					{ type: 'string', ...(isFile ? { format: 'binary' } : {}) },
				]),
			),
		},
	};
};

interface Body {
	isLost: boolean;
	media?: object;
	type?: string;
}

/** What a JSON says, with nothing under the name of a credential. */
const withoutCredentials = (value: unknown): unknown => {
	if (Array.isArray(value)) return value.map(withoutCredentials);
	if (typeof value !== 'object' || value === null) return value;

	return Object.fromEntries(
		Object.entries(value).map(([name, held]) => [
			name,
			isCredentialName(name) && typeof held !== 'object'
				? ''
				: withoutCredentials(held),
		]),
	);
};

/** A text with the credentials it says out of it. */
const hushed = (text: string) => {
	const keeper = new SecretKeeper('', []);

	return keeper.text(keeper.fields(text));
};

/** A body that is a text: JSON goes as what it says. */
const textBody = (type: string, isJson: boolean, text: string): Body => {
	if (!isJson)
		return {
			isLost: false,
			media: { example: hushed(text), schema: { type: 'string' } },
			type: type || 'text/plain',
		};

	const media = { schema: {} };
	const whole = type || 'application/json';

	try {
		const example = withoutCredentials(JSON.parse(text));

		return { isLost: false, media: { ...media, example }, type: whole };
	} catch {
		return { isLost: true, media, type: whole };
	}
};

/** The body of a request: its type, and an example of it. */
const readBody = (entry: HttpEntry, variables: Variables): Body => {
	const { body } = entry;
	const mode = bodyModeOf(entry);
	const type = String(headerOf(entry, 'content-type') ?? '')
		.split(';', 1)
		.join('')
		.trim();

	if (body === null || body === '') return { isLost: false };
	// what it asks for with one of these is not to have a body, by the standard
	if (entry.method === 'GET' || entry.method === 'HEAD')
		return { isLost: true };
	if (mode === 'form')
		return {
			isLost: false,
			media: fieldsBody(readForm(body), variables),
			type: 'application/x-www-form-urlencoded',
		};
	if (mode === 'multipart')
		return {
			isLost: false,
			media: fieldsBody(readMultipart(body), variables),
			type: 'multipart/form-data',
		};
	if (mode === 'file')
		return {
			isLost: false,
			media: { schema: { format: 'binary', type: 'string' } },
			type: type || 'application/octet-stream',
		};

	return textBody(
		type,
		mode === 'json' || mode === 'graphql',
		fillVariables(body, variables),
	);
};

interface Operation {
	server: string;
	[key: string]: unknown;
}

/** Makes the description of an API out of requests, one at a time. */
class ApiWriter {
	add(request: MergedRequest) {
		const whole = wholeRequest(
			{ requests: [], variables: {} },
			request.entry,
		);
		const { entry } = whole;
		const { folders, title } = pathOf(request);
		const variables = this.#variables;
		const { path, server } = splitAddress(entry.url, variables);
		const { key, parameters } = this.#path(path);
		const method = entry.method.toLowerCase();
		const operations = this.paths.get(key) ?? new Map<string, Operation>();

		if (operations.has(method)) {
			this.lost.push({ reason: 'repeated', what: title });

			return;
		}

		const headers = readHeaders(entry, variables);
		const security = [...readSecurity(whole), ...headers.security];
		const body = readBody(entry, variables);
		const [tag, ...inner] = folders;
		const id = slugFor(entry.id || title, this.#ids);

		this.#ids.push(id);
		for (const { name, scheme } of security) this.schemes.set(name, scheme);
		for (const [is, reason] of [
			[whole.auth?.kind === 'aws', 'auth'],
			[body.isLost, 'body'],
			[server === '', 'server'],
			[entry.before.trim() !== '' || entry.after.trim() !== '', 'script'],
		] as const)
			if (is) this.lost.push({ reason, what: title });
		this.lost.push(...lossesOf(request));

		const query = paramsOf(entry)
			.filter(({ name }) => name !== '')
			.map(({ isOff, name, value }): Parameter => ({
				in: 'query',
				name,
				...(isOff ? {} : { required: true }),
				schema: { type: 'string' },
				...exampleOf(name, value, variables),
			}));
		// two of the same name are one with a list, which is one here
		const all = new Map(
			[...parameters, ...query, ...headers.parameters].map((one) => [
				`${one.in} ${one.name}`,
				one,
			]),
		);

		operations.set(method, {
			server,
			...(tag === undefined ? {} : { tags: [tag] }),
			operationId: id,
			summary: [...inner, title].join(' / '),
			...(all.size > 0 ? { parameters: [...all.values()] } : {}),
			...(body.type === undefined
				? {}
				: {
						requestBody: {
							content: { [body.type]: body.media },
							required: true,
						},
					}),
			...(security.length > 0
				? {
						security: [
							Object.fromEntries(
								security.map(({ name }) => [name, []]),
							),
						],
					}
				: {}),
			responses: { default: { description: 'The answer' } },
		});
		this.paths.set(key, operations);
	}

	/** The path with its names between braces, the same for all the requests of it. */
	#path(written: string) {
		const path = written.startsWith('/') ? written : `/${written}`;
		const shape = path.replaceAll(NAMED, '{}');
		const given: string[] = [];

		for (const match of path.matchAll(NAMED)) {
			const plain = plainName(match.groups?.name);
			let name = plain;

			for (let count = 2; given.includes(name); count += 1)
				name = `${plain}-${count}`;

			given.push(name);
		}

		const names = this.#names.get(shape) ?? given;
		let at = 0;

		this.#names.set(shape, names);

		return {
			key: shape.replaceAll('{}', () => {
				at += 1;

				return `{${names[at - 1] ?? 'value'}}`;
			}),
			parameters: [...path.matchAll(NAMED)].map(
				([whole], index): Parameter => ({
					in: 'path',
					name: names[index] ?? 'value',
					required: true,
					schema: { type: 'string' },
					...exampleOf(names[index] ?? '', whole, this.#variables),
				}),
			),
		};
	}

	constructor(variables: Variables) {
		// one that has a credential is only told by its name
		this.#variables = Object.fromEntries(
			Object.entries(variables).filter(
				([name]) => !isCredentialName(name),
			),
		);
	}

	readonly lost: Lost[] = [];

	readonly paths = new Map<string, Map<string, Operation>>();

	readonly schemes = new Map<string, Record<string, string>>();

	readonly #ids: string[] = [];

	/** The name each part of a path has, by the path with none of them. */
	readonly #names = new Map<string, string[]>();

	readonly #variables: Variables;
}

/**
 * Writes requests as the description of an API (OpenAPI 3.0): their paths, what each
 * takes and an example of it. It says how to ask, and never with what: no secret is in
 * it but by its name.
 *
 * @param name - what the API is called
 * @param sources - the files, and which of their requests
 * @param options - how it is written
 * @param options.yaml - whether it is YAML and not JSON
 *
 * @returns the description, and what is not in it
 */
export const toOpenApi = async (
	name: string,
	sources: readonly ExportSource[],
	{ yaml = false }: { yaml?: boolean } = {},
): Promise<Exported> => {
	const { lost, requests, secrets, variables } = mergeSources(sources);
	const writer = new ApiWriter(variables);

	for (const request of requests)
		if (isLiveMethod(request.entry.method))
			lost.push({ reason: 'protocol', what: pathOf(request).title });
		else writer.add(request);

	const counts = new Map<string, number>();

	for (const operations of writer.paths.values())
		for (const { server } of operations.values())
			if (server !== '')
				counts.set(server, (counts.get(server) ?? 0) + 1);

	const [main] = [...counts].toSorted(([, a], [, b]) => b - a).at(0) ?? [];
	const document = {
		info: { title: name, version: '1.0.0' },
		openapi: '3.0.3',
		...(main === undefined ? {} : { servers: [{ url: main }] }),
		paths: Object.fromEntries(
			[...writer.paths].map(([path, operations]) => [
				path,
				Object.fromEntries(
					[...operations].map(
						([method, { server, ...operation }]) => [
							method,
							server === '' || server === main
								? operation
								: { ...operation, servers: [{ url: server }] },
						],
					),
				),
			]),
		),
		...(writer.schemes.size > 0
			? {
					components: {
						securitySchemes: Object.fromEntries(writer.schemes),
					},
				}
			: {}),
	};
	let text = `${JSON.stringify(document, null, 2)}\n`;

	if (yaml) {
		const { stringify } = await import('yaml');

		text = stringify(document);
	}

	return {
		lost: [...lost, ...writer.lost],
		// the others are only in what says who asks, which is told with no name
		secrets: secrets.filter((secret) => text.includes(secret)),
		text,
	};
};
