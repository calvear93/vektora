import {
	authOf,
	bodyModeOf,
	readForm,
	readGraphql,
	readMultipart,
} from '../../viewers/http/http-body.model.ts';
import { paramsOf } from '../../viewers/http/http-edit.model.ts';
import {
	type HttpEntry,
	isLiveMethod,
	linesOf,
} from '../../viewers/http/http.model.ts';
import { isCredentialName } from '../import/credentials.model.ts';
import { type WholeRequest, wholeRequest } from '../auth/whole.model.ts';
import {
	type Exported,
	type ExportSource,
	lossesOf,
	type MergedRequest,
	mergeSources,
	pathOf,
} from './merge.model.ts';

const SCHEMA =
	'https://schema.getpostman.com/json/collection/v2.1.0/collection.json';

/** A folder of a collection, or a request in it. */
interface Item {
	name: string;
	item?: Item[];
	[key: string]: unknown;
}

/** An address, whole and in the parts the program shows. */
const writeUrl = (entry: HttpEntry) => {
	const [raw = ''] = entry.url.split('#', 1);
	const [address = ''] = raw.split('?', 1);
	const scheme = /^(?<name>https?):\/\//iu.exec(address);
	const [host = '', ...path] = address
		.slice(scheme?.[0].length ?? 0)
		.split('/');
	const query = paramsOf(entry).map(({ isOff, name, value }) => ({
		key: name,
		value,
		...(isOff ? { disabled: true } : {}),
	}));

	return {
		raw,
		...(scheme ? { protocol: scheme.groups?.name?.toLowerCase() } : {}),
		host: [host],
		...(path.length > 0 ? { path } : {}),
		...(query.length > 0 ? { query } : {}),
	};
};

const LANGUAGES: Readonly<Partial<Record<string, string>>> = {
	json: 'json',
	xml: 'xml',
};

const writeBody = (entry: HttpEntry) => {
	const mode = bodyModeOf(entry);
	const { body } = entry;

	if (body === null || body === '') return null;
	if (mode === 'file')
		return { file: { src: body.trim().slice(1).trim() }, mode: 'file' };
	if (mode === 'form')
		return {
			mode: 'urlencoded',
			urlencoded: readForm(body).map(({ name, value }) => ({
				key: name,
				type: 'text',
				value,
			})),
		};
	if (mode === 'multipart')
		return {
			mode: 'formdata',
			formdata: readMultipart(body).map(
				({ isFile, name, type, value }) => ({
					key: name,
					...(isFile
						? { src: value, type: 'file' }
						: { type: 'text', value }),
					...(type === undefined ? {} : { contentType: type }),
				}),
			),
		};

	const graphql = mode === 'graphql' ? readGraphql(body) : null;

	if (graphql) return { graphql, mode: 'graphql' };

	return {
		mode: 'raw',
		options: { raw: { language: LANGUAGES[mode] ?? 'text' } },
		raw: body,
	};
};

const pair = (key: string, value: string) => ({
	key,
	type: 'string',
	value,
});

const writeAuth = ({ auth, entry }: WholeRequest) => {
	const { kind, name, value } = authOf(entry);

	if (auth?.kind === 'digest')
		return {
			digest: [
				pair('username', auth.user),
				pair('password', auth.password),
			],
			type: 'digest',
		};
	if (auth?.kind === 'aws')
		return {
			awsv4: [
				pair('accessKey', auth.accessKey),
				pair('secretKey', auth.secretKey),
				pair('region', auth.region),
				pair('service', auth.service),
				pair('sessionToken', auth.session),
			],
			type: 'awsv4',
		};
	// the token is of the settings of the app: there it is a variable of its name
	if (auth?.kind === 'oauth2')
		return {
			oauth2: [
				pair('accessToken', `{{${auth.name}}}`),
				pair('addTokenTo', 'header'),
			],
			type: 'oauth2',
		};
	if (kind === 'bearer')
		return { bearer: [pair('token', value)], type: 'bearer' };
	if (kind === 'basic')
		return {
			basic: [pair('username', name), pair('password', value)],
			type: 'basic',
		};

	return null;
};

const writeScript = (listen: 'prerequest' | 'test', script: string) =>
	script.trim() === ''
		? []
		: [
				{
					listen,
					script: { exec: linesOf(script), type: 'text/javascript' },
				},
			];

const writeItem = (request: MergedRequest, name: string): Item => {
	const whole = wholeRequest({ requests: [], variables: {} }, request.entry);
	const { entry } = whole;
	const auth = writeAuth(whole);
	const body = writeBody(entry);
	const isMultipart = body?.mode === 'formdata';
	const event = [
		...writeScript('prerequest', entry.before),
		...writeScript('test', entry.after),
	];

	return {
		name,
		...(event.length > 0 ? { event } : {}),
		protocolProfileBehavior: { followRedirects: entry.follow },
		response: [],
		request: {
			method: entry.method,
			...(auth ? { auth } : {}),
			header: entry.headers
				.filter(({ isOff, name: header }) => {
					const lower = header.toLowerCase();

					// it writes these two by itself
					return (
						isOff ||
						!(
							(auth !== null && lower === 'authorization') ||
							(isMultipart && lower === 'content-type')
						)
					);
				})
				.map(({ isOff, name: header, value }) => ({
					key: header,
					value,
					...(isOff ? { disabled: true } : {}),
				})),
			...(body ? { body } : {}),
			url: writeUrl(entry),
		},
	};
};

/** Puts a request in its folder, making the ones there are not. */
const putItem = (items: Item[], folders: readonly string[], item: Item) => {
	let held = items;

	for (const name of folders) {
		// two that are together: a folder that comes again later keeps the order
		let folder = held.at(-1);

		if (folder?.name !== name || !folder.item) {
			folder = { item: [], name };
			held.push(folder);
		}

		held = folder.item ?? [];
	}

	held.push(item);
};

/**
 * Writes requests as a collection of Postman (v2.1). A secret is a variable of its name,
 * marked as secret and with no value.
 *
 * @param name - what the collection is called
 * @param sources - the files, and which of their requests
 *
 * @returns the collection, and what is not in it
 */
export const toPostman = (
	name: string,
	sources: readonly ExportSource[],
): Exported => {
	const { lost, requests, secrets, variables } = mergeSources(sources);
	const items: Item[] = [];
	const names = new Map<string, string>();

	for (const secret of secrets) {
		let own = secret;

		// a variable may be called as a secret is, and they are not the same
		while (
			Object.hasOwn(variables, own) ||
			[...names.values()].includes(own)
		)
			own = `${own}_SECRET`;

		names.set(secret, own);
	}

	/** Names each thing as that program does. */
	const say = (value: unknown): unknown => {
		if (typeof value === 'string')
			return value
				.replaceAll(
					/\{\{\s*secret:(?<name>\w+)\s*\}\}/gu,
					(_whole, secret: string) =>
						`{{${names.get(secret) ?? secret}}}`,
				)
				.replaceAll(/(?<=\{\{\s*\$)uuid(?=\s*\}\})/gu, 'guid');
		if (Array.isArray(value)) return value.map(say);
		if (typeof value === 'object' && value !== null)
			return Object.fromEntries(
				Object.entries(value).map(([key, held]) => [key, say(held)]),
			);

		return value;
	};

	for (const request of requests) {
		const { folders, title } = pathOf(request);

		if (isLiveMethod(request.entry.method)) {
			lost.push({ reason: 'protocol', what: title });

			continue;
		}

		lost.push(...lossesOf(request));
		putItem(items, folders, writeItem(request, title));
	}

	return {
		lost,
		secrets,
		text: `${JSON.stringify(
			say({
				info: { name, schema: SCHEMA },
				item: items,
				variable: [
					// a credential goes with its name, to be written there
					...Object.entries(variables).map(([key, value]) =>
						isCredentialName(key) && !value.includes('{{')
							? { key, type: 'secret', value: '' }
							: { key, type: 'string', value },
					),
					...[...names.values()].map((key) => ({
						key,
						type: 'secret',
						value: '',
					})),
				],
			}),
			null,
			'\t',
		)}\n`,
	};
};
