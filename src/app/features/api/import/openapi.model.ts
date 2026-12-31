import {
	type FormField,
	writeForm,
	writeMultipart,
} from '../../viewers/http/http-body.model.ts';
import { type HeaderChange } from '../../viewers/http/http-edit.model.ts';
import {
	type Collected,
	collected,
	draftOf,
	variableName,
} from './draft.model.ts';
import {
	isObject,
	listOf,
	objectOf,
	own,
	type Plain,
	textOf,
} from './plain.model.ts';
import { SchemaReader, toXml } from './schema-sample.model.ts';

/**
 * Whether what was read describes an API: OpenAPI 3 or Swagger 2.
 *
 * @param value - what was read
 *
 * @returns whether it does
 */
export const isOpenApi = (value: unknown) =>
	isObject(value) &&
	(textOf(value.openapi).startsWith('3.') ||
		/^2(?:\.|$)/u.test(textOf(value.swagger)));

/** What a request takes of who asks and of its parameters. */
interface Asked {
	cookies: string[];
	headers: HeaderChange[];
	offParams: string[];
	query: string[];
}

/** Each operation of a path: any other key of it says something else. */
const METHODS = [
	'get',
	'put',
	'post',
	'patch',
	'delete',
	'head',
	'options',
	'trace',
];

/** What the text of a value is, for a parameter or a field. */
const written = (value: unknown) =>
	typeof value === 'object' && value !== null
		? JSON.stringify(value)
		: textOf(value);

/** The bodies a request may send, the ones that are easier to write first. */
const TYPES: readonly RegExp[] = [
	/^application\/(?:[\w\-.]+\+)?json\b/iu,
	/^application\/x-w{3}-form-urlencoded\b/iu,
	/^multipart\/form-data\b/iu,
	/\bxml\b/iu,
	/^text\//iu,
];

const chooseType = (types: readonly string[]) => {
	for (const pattern of TYPES) {
		const found = types.find((type) => pattern.test(type));

		if (found !== undefined) return found;
	}

	return types[0];
};

const NO_SERVER = 'https://example.com';

/** The address of a server, with the values its variables have at first. */
const addressOf = (server: Plain) => {
	const variables = objectOf(server.variables);

	return textOf(server.url)
		.replaceAll(/\{(?<name>[^{}]+)\}/gu, (whole, name: string) =>
			Object.hasOwn(variables, name)
				? textOf(objectOf(variables[name]).default)
				: whole,
		)
		.replace(/\/$/u, '');
};

/** Reads one of the two. What they say in another way is made the same first. */
class ApiReader {
	run() {
		this.read.variables.baseUrl = this.#server();

		for (const [path, value] of Object.entries(
			objectOf(this.#root.paths),
		)) {
			// `x-…` is of who wrote it
			if (!path.startsWith('/')) continue;

			const { held } = this.#schemas.follow(value);
			const shared = listOf(held.parameters).map(
				(one) => this.#schemas.follow(one).held,
			);

			for (const method of METHODS)
				if (isObject(held[method]))
					this.#operation(path, method, held[method], shared);
		}

		for (const name of Object.keys(objectOf(this.#root.webhooks)))
			this.read.skipped.add('callback', name);

		return this.read;
	}

	/** Who asks, by the first way a request may say it. */
	#addAuth(operation: Plain, asked: Asked) {
		const wanted = listOf(operation.security ?? this.#root.security).find(
			(one) => Object.keys(one).length > 0,
		);
		const schemes = objectOf(
			this.#isOld
				? this.#root.securityDefinitions
				: objectOf(this.#root.components).securitySchemes,
		);

		for (const id of Object.keys(wanted ?? {})) {
			const { held } = this.#schemas.follow(own(schemes, id));
			const type = textOf(held.type).toLowerCase();
			const way =
				type === 'http' ? textOf(held.scheme).toLowerCase() : type;

			if (way === 'apikey') this.#addKey(held, id, asked);
			else if (way === 'basic') {
				this.read.variables.username ??= '';
				asked.headers.push({
					isOff: false,
					name: 'Authorization',
					value: `Basic {{username}}:${this.#secret(id)}`,
				});
			} else if (['bearer', 'oauth2', 'openidconnect'].includes(way))
				// how a token is got is not said here: it is one to be written
				asked.headers.push({
					isOff: false,
					name: 'Authorization',
					value: `Bearer ${this.#secret(id)}`,
				});
			else this.read.skipped.add('authentication', way || id);
		}
	}

	/** Puts a key where its way of asking says. */
	#addKey(held: Plain, id: string, asked: Asked) {
		const name = textOf(held.name);
		const value = this.#secret(id);

		if (held.in === 'query')
			asked.query.push(
				[writeForm([{ name, value: '' }]), value].join(''),
			);
		else if (held.in === 'cookie') asked.cookies.push(`${name}=${value}`);
		else asked.headers.push({ isOff: false, name, value });
	}

	#addParameter(parameter: Plain, asked: Asked) {
		const name = textOf(parameter.name);
		const isNeeded = parameter.required === true;
		const said = this.#exampleOf(parameter);
		// a list goes with its name for each, unless it is said that it goes in one
		const isRepeated =
			parameter.in === 'query' &&
			(this.#isOld
				? parameter.collectionFormat === 'multi'
				: parameter.explode !== false);
		const values = Array.isArray(said)
			? isRepeated
				? said.map(written)
				: [said.map(written).join(',')]
			: [said === undefined || said === 'string' ? '' : written(said)];
		const [value = ''] = values;

		if (parameter.in === 'path') {
			const variable = variableName(name);

			if (value !== '' && variable !== '')
				this.read.variables[variable] ??= value;
		} else if (parameter.in === 'query')
			(isNeeded ? asked.query : asked.offParams).push(
				...(values.length > 0 ? values : ['']).map((one) =>
					writeForm([{ name, value: one }]),
				),
			);
		else if (
			parameter.in === 'header' &&
			// the body and the ways to ask say these
			!/^(?:accept|authorization|content-type)$/iu.test(name)
		)
			asked.headers.push({ isOff: !isNeeded, name, value });
		else if (parameter.in === 'cookie' && isNeeded)
			asked.cookies.push(`${name}=${value}`);
	}

	#body(operation: Plain, parameters: readonly Plain[]) {
		const schemas = this.#schemas;

		if (!this.#isOld) {
			const { held } = schemas.follow(operation.requestBody);
			const content = objectOf(held.content);
			const type = chooseType(Object.keys(content));

			if (type === undefined) return null;

			const media = objectOf(content[type]);

			return {
				schema: schemas.follow(media.schema).held,
				type,
				value: schemas.said(media) ?? schemas.sample(media.schema),
			};
		}

		const consumes = [operation.consumes, this.#root.consumes].find(
			(one) => Array.isArray(one) && one.length > 0,
		) as unknown[] | undefined;
		const types = (consumes ?? []).map(textOf);
		const whole = parameters.find((one) => one.in === 'body');

		if (whole)
			return {
				schema: schemas.follow(whole.schema).held,
				type: chooseType(types) ?? 'application/json',
				value: schemas.sample(whole.schema),
			};

		const fields = parameters.filter((one) => one.in === 'formData');

		if (fields.length === 0) return null;

		const hasFile = fields.some((one) => one.type === 'file');

		return {
			schema: {
				properties: Object.fromEntries(
					fields.map((one) => [
						textOf(one.name),
						one.type === 'file'
							? { format: 'binary', type: 'string' }
							: {},
					]),
				),
			},
			type:
				hasFile || types.some((type) => type.startsWith('multipart/'))
					? 'multipart/form-data'
					: 'application/x-www-form-urlencoded',
			value: Object.fromEntries(
				fields.map((one) => [
					textOf(one.name),
					one.type === 'file' ? '' : (schemas.sample(one) ?? ''),
				]),
			),
		};
	}

	/** What a parameter says it may be; empty when it is only its type. */
	#exampleOf(parameter: Plain) {
		const [media] = Object.values(objectOf(parameter.content));

		return (
			this.#schemas.said(parameter) ??
			this.#schemas.sample(
				this.#isOld
					? parameter
					: (parameter.schema ?? objectOf(media).schema),
			)
		);
	}

	#operation(
		path: string,
		method: string,
		operation: Plain,
		shared: readonly Plain[],
	) {
		const schemas = this.#schemas;
		const title =
			textOf(operation.summary) ||
			textOf(operation.operationId) ||
			`${method.toUpperCase()} ${path}`;
		const byPlace = new Map(
			[
				...shared,
				...listOf(operation.parameters).map(
					(one) => schemas.follow(one).held,
				),
			].map((one) => [`${textOf(one.in)} ${textOf(one.name)}`, one]),
		);
		const parameters = [...byPlace.values()];
		const [place = {}] = listOf(operation.servers);
		const server = addressOf(place);
		const asked: Asked = {
			cookies: [],
			headers: [],
			offParams: [],
			query: [],
		};

		this.#addAuth(operation, asked);
		for (const parameter of parameters)
			this.#addParameter(parameter, asked);

		const { cookies, headers, offParams, query } = asked;

		if (cookies.length > 0)
			headers.push({
				isOff: false,
				name: 'Cookie',
				value: cookies.join('; '),
			});

		const { text, type } = this.#writeBody(
			this.#body(operation, parameters),
			title,
		);

		if (type !== null)
			headers.push({ isOff: false, name: 'Content-Type', value: type });
		if (operation.callbacks !== undefined)
			this.read.skipped.add('callback', title);

		const [tag] = Array.isArray(operation.tags) ? operation.tags : [];

		this.read.drafts.push(
			draftOf({
				body: text,
				folders: textOf(tag) === '' ? [] : [textOf(tag)],
				headers,
				method: method.toUpperCase(),
				offParams,
				title,
				url: [
					// one that is in another place says where
					/^https?:\/\//iu.test(server) ? server : '{{baseUrl}}',
					path.replaceAll(
						/\{(?<name>[^{}]+)\}/gu,
						(_whole, name: string) => `{{${variableName(name)}}}`,
					),
					...(query.length > 0 ? ['?', query.join('&')] : []),
				].join(''),
			}),
		);
	}

	/** The name of a secret the person is to write: the file has no value for it. */
	#secret(id: string) {
		const variable = variableName(id) || 'token';

		this.read.secretNames.add(variable);
		this.read.variables[variable] ??= '';

		return `{{${variable}}}`;
	}

	/** The address of the API, with the values its variables have at first. */
	#server() {
		const { skipped } = this.read;
		let addresses: string[];

		if (this.#isOld) {
			const host = textOf(this.#root.host);
			const base = textOf(this.#root.basePath).replace(/\/$/u, '');
			const schemes = Array.isArray(this.#root.schemes)
				? this.#root.schemes.map(textOf)
				: [];
			const scheme = schemes.includes('https')
				? 'https'
				: (schemes.find((one) => one.startsWith('http')) ?? 'https');

			addresses = [host === '' ? base : `${scheme}://${host}${base}`];
		} else addresses = listOf(this.#root.servers).map(addressOf);

		const [first = '', ...others] = addresses;

		for (const other of others) skipped.add('otherServer', other);
		if (/^https?:\/\//iu.test(first)) return first;

		// one that starts at the site the file came from, which is not known
		skipped.add('noServer', first);

		return `${NO_SERVER}/${first.replace(/^\//u, '')}`.replace(/\/$/u, '');
	}

	/** The body of a request in its text, and what it says it is. */
	#writeBody(
		body: { schema: Plain; type: string; value: unknown } | null,
		what: string,
	): { text: string | null; type: string | null } {
		if (body === null) return { text: null, type: null };

		const { schema, type, value } = body;
		const isMultipart = type.startsWith('multipart/');

		if (isMultipart || type.includes('x-www-form-urlencoded')) {
			const properties = objectOf(schema.properties);
			const fields = Object.entries(objectOf(value)).map(
				([name, held]): FormField => {
					const inner = this.#schemas.follow(
						Object.hasOwn(properties, name)
							? properties[name]
							: undefined,
					).held;
					const items = this.#schemas.follow(inner.items).held;
					const isFile =
						isMultipart &&
						[inner, items].some(
							(one) =>
								one.format === 'binary' ||
								textOf(one.contentMediaType) !== '',
						);

					return {
						isFile,
						name,
						value: isFile ? './file' : written(held),
					};
				},
			);

			return isMultipart
				? {
						text: writeMultipart(fields),
						type: 'multipart/form-data; boundary=vektora-form',
					}
				: { text: writeForm(fields), type };
		}

		if (/\bjson\b/iu.test(type))
			return {
				type,
				text:
					value === undefined
						? '{}'
						: (JSON.stringify(value, null, 2) ?? '{}'),
			};
		if (/\bxml\b/iu.test(type))
			return {
				type,
				text:
					typeof value === 'string'
						? value
						: toXml(
								textOf(objectOf(schema.xml).name) || 'root',
								value,
							),
			};
		if (type.startsWith('text/'))
			return { text: written(value) || null, type };

		// what it holds is no text: it is taken of a file
		if (schema.format === 'binary' || value === undefined)
			return { text: '< ./file', type };

		this.read.skipped.add('body', what);

		return { text: null, type: null };
	}

	constructor(root: Plain) {
		this.#root = root;
		this.#isOld = root.swagger !== undefined;
		this.read = collected(textOf(objectOf(root.info).title) || 'api');
		this.#schemas = new SchemaReader(root, this.read.skipped);
	}

	readonly read: Collected;

	readonly #isOld: boolean;

	readonly #root: Plain;

	readonly #schemas: SchemaReader;
}

/**
 * Reads the description of an API: a request for each of its operations, with an example
 * of what each takes.
 *
 * @param value - what was read of its file
 *
 * @returns what it has
 */
export const readOpenApi = (value: unknown): Collected =>
	new ApiReader(objectOf(value)).run();
