import {
	type FormField,
	writeForm,
	writeMultipart,
} from '../../viewers/http/http-body.model.ts';
import {
	authNames,
	type AuthPlace,
	type Collected,
	collected,
	type Draft,
	draftOf,
	sends,
	type SkipList,
	withParams,
} from './draft.model.ts';
import {
	isObject,
	listOf,
	objectOf,
	type Plain,
	textOf,
} from './plain.model.ts';

const V5 = 'collection.insomnia.rest/5';

/**
 * Whether what was read is what Insomnia exports, in its version 4 or 5.
 *
 * @param value - what was read
 *
 * @returns whether it is
 */
export const isInsomnia = (value: unknown) =>
	isObject(value) &&
	((value._type === 'export' && Array.isArray(value.resources)) ||
		textOf(value.type).startsWith(V5));

/** The tags that have a name here. */
const TAGS: ReadonlyArray<[pattern: RegExp, name: string]> = [
	[/^uuid\b/u, '{{$guid}}'],
	[/^now\s+["']unix["']/u, '{{$timestamp}}'],
	[/^(?:now|timestamp)\b/u, '{{$isoTimestamp}}'],
];

/** The names and the tags of a text, as they are written here. */
const names = (text: string, skipped: SkipList) =>
	text
		.replaceAll(/\{%(?<tag>[^%]*)%\}/gu, (whole: string, tag: string) => {
			const plain = tag.trim();
			const known = TAGS.find(([pattern]) => pattern.test(plain));

			if (known) return known[1];

			const [word = ''] = plain.split(/\s/u, 1);

			skipped.add('template', word);

			return `{{${word || whole}}}`;
		})
		.replaceAll(/\{\{(?<name>[^{}]*)\}\}/gu, (_whole, name: string) => {
			const plain = name
				.trim()
				.replace(/^_\.?/u, '')
				.replaceAll(
					/\[["']?(?<key>[^"'[\]]{0,100})["']?\]/gu,
					'.$<key>',
				)
				.replace(/^\./u, '');

			return `{{${plain}}}`;
		});

/** The values of an environment: one inside another is named by its path. */
const flatten = (value: unknown, skipped: SkipList) => {
	const found: Record<string, string> = {};
	const visit = (held: unknown, path: string) => {
		if (isObject(held))
			for (const [key, inner] of Object.entries(held))
				visit(inner, path === '' ? key : `${path}.${key}`);
		else if (Array.isArray(held)) found[path] = JSON.stringify(held);
		else if (path !== '') found[path] = names(textOf(held), skipped);
	};

	visit(value, '');

	return found;
};

/** A request of either version, with what is around it. */
interface Around {
	auth: Plain;
	folders: string[];
	headers: Plain[];
}

const readAuth = (
	auth: Plain,
	say: (value: unknown) => string,
	skipped: SkipList,
): AuthPlace => {
	const kind = textOf(auth.type);

	if (auth.disabled === true || ['', 'none'].includes(kind)) return {};
	if (kind === 'bearer')
		return {
			header: [
				'Authorization',
				`${say(auth.prefix) || 'Bearer'} ${say(auth.token)}`,
			],
		};
	if (kind === 'basic')
		return {
			header: [
				'Authorization',
				`Basic ${say(auth.username)}:${say(auth.password)}`,
			],
		};
	if (kind === 'apikey') {
		const pair: [string, string] = [
			say(auth.key) || 'X-API-Key',
			say(auth.value),
		];

		if (/query/iu.test(textOf(auth.addTo)))
			return { param: writeForm([{ name: pair[0], value: pair[1] }]) };

		return /cookie/iu.test(textOf(auth.addTo))
			? { header: ['Cookie', pair.join('=')] }
			: { header: pair };
	}

	const token = say(auth.accessToken);

	if (kind === 'oauth2' && token !== '')
		return { header: ['Authorization', `Bearer ${token}`] };

	skipped.add('authentication', kind);

	return {};
};

const readBody = (
	body: Plain,
	say: (value: unknown) => string,
): { text: string | null; type: string } => {
	const type = textOf(body.mimeType);
	const fields = listOf(body.params)
		.filter(({ disabled }) => disabled !== true)
		.map(({ fileName, name, type: kind, value }): FormField => ({
			isFile: kind === 'file',
			name: say(name),
			value: kind === 'file' ? say(fileName) || './file' : say(value),
		}));

	if (type.startsWith('multipart/'))
		return {
			text: writeMultipart(fields),
			type: 'multipart/form-data; boundary=vektora-form',
		};
	if (type === 'application/x-www-form-urlencoded' && fields.length > 0)
		return { text: writeForm(fields), type };
	if (textOf(body.fileName) !== '')
		return { text: `< ${say(body.fileName)}`, type };

	const text = say(body.text);

	return {
		text: text === '' ? null : text,
		type: type === 'application/graphql' ? 'application/json' : type,
	};
};

/** What a script of Insomnia is given is what the one of Postman is, by another name. */
const readScript = (value: unknown) =>
	textOf(value).replaceAll(/\binsomnia(?=\.)/gu, 'pm');

const readRequest = (
	request: Plain,
	around: Around,
	skipped: SkipList,
): Draft => {
	const say = (value: unknown) => names(textOf(value), skipped);
	const title = textOf(request.name);
	const scripts = objectOf(request.scripts);
	const own = objectOf(request.authentication);
	const auth = readAuth(
		textOf(own.type) === '' ? around.auth : own,
		say,
		skipped,
	);
	const headers = [...around.headers, ...listOf(request.headers)]
		.map(({ disabled, name, value }) => ({
			isOff: disabled === true,
			name: say(name),
			value: say(value),
		}))
		.filter(({ name }) => name !== '');
	const body = readBody(objectOf(request.body), say);

	if (auth.header && !sends(headers, auth.header[0].toLowerCase()))
		headers.unshift({
			isOff: false,
			name: auth.header[0],
			value: auth.header[1],
		});
	if (body.text !== null && body.type !== '') {
		// the boundary is the one that is written here
		const kept = body.type.startsWith('multipart/')
			? headers.filter(
					({ name }) => name.toLowerCase() !== 'content-type',
				)
			: headers;

		headers.splice(0, headers.length, ...kept);
		if (!sends(headers, 'content-type'))
			headers.push({
				isOff: false,
				name: 'Content-Type',
				value: body.type,
			});
	}

	let url = say(request.url);

	for (const { name, value } of listOf(request.pathParameters))
		url = url
			.split('/')
			.map((part) =>
				part === `:${textOf(name)}`
					? say(value) || `{{${textOf(name)}}}`
					: part,
			)
			.join('/');

	const params = listOf(request.parameters)
		.filter(({ name }) => textOf(name) !== '')
		.map(({ disabled, name, value }) => ({
			isOff: disabled === true,
			text: writeForm([{ name: say(name), value: say(value) }]),
		}));

	return draftOf({
		after: readScript(request.afterResponseScript ?? scripts.afterResponse),
		before: readScript(request.preRequestScript ?? scripts.preRequest),
		body: body.text,
		credentials: authNames(auth),
		folders: around.folders,
		headers,
		method: textOf(request.method) || 'GET',
		title,
		...withParams(url, [
			...params,
			...(auth.param === undefined
				? []
				: [{ isOff: false, text: auth.param }]),
		]),
	});
};

const inside = (around: Around, folder: Plain): Around => {
	const own = objectOf(folder.authentication);

	return {
		auth: textOf(own.type) === '' ? around.auth : own,
		folders: [...around.folders, textOf(folder.name)],
		headers: [...around.headers, ...listOf(folder.headers)],
	};
};

interface Environment {
	name: string;
	variables: Record<string, string>;
}

/**
 * Puts the environments in: what one of them changes is of each, and of the one they
 * start from, with the value there is for the ones that do not; the rest is of the file.
 */
const putEnvironments = (
	read: Collected,
	base: Environment,
	others: readonly Environment[],
) => {
	const changed = new Set(
		others.flatMap(({ variables }) => Object.keys(variables)),
	);
	const isOfAll = ([name]: [string, string]) => !changed.has(name);
	const pairs = Object.entries(base.variables);
	const own = Object.fromEntries(pairs.filter((pair) => !isOfAll(pair)));

	Object.assign(read.variables, Object.fromEntries(pairs.filter(isOfAll)));
	if (Object.keys(own).length > 0)
		read.environments.push({ name: base.name, variables: own });
	for (const { name, variables } of others)
		read.environments.push({ name, variables: { ...own, ...variables } });
};

const readV5 = (root: Plain): Collected => {
	const read = collected(textOf(root.name) || 'insomnia');
	const visit = (items: readonly Plain[], around: Around) => {
		for (const item of items) {
			if (Array.isArray(item.children)) {
				Object.assign(
					read.variables,
					flatten(item.environment, read.skipped),
				);
				visit(listOf(item.children), inside(around, item));
			} else if (
				// one with no method is a socket or a call of gRPC
				typeof item.method === 'string' &&
				!/^(?:grpc|socketio|ws)-req/u.test(
					textOf(objectOf(item.meta).id),
				)
			)
				read.drafts.push(readRequest(item, around, read.skipped));
			else read.skipped.add('protocol', textOf(item.name));
		}
	};
	const environments = objectOf(root.environments);

	visit(listOf(root.collection), { auth: {}, folders: [], headers: [] });
	putEnvironments(
		read,
		{
			name: textOf(environments.name),
			variables: flatten(environments.data, read.skipped),
		},
		listOf(environments.subEnvironments).map(({ data, name }) => ({
			name: textOf(name),
			variables: flatten(data, read.skipped),
		})),
	);

	return read;
};

const readV4 = (root: Plain): Collected => {
	const resources = listOf(root.resources);
	const children = new Map<string, Plain[]>();
	const workspaces = resources.filter(({ _type }) => _type === 'workspace');
	const [workspace] = workspaces;
	const read = collected(textOf(workspace?.name) || 'insomnia');
	const ids = new Set(resources.map(({ _id }) => textOf(_id)));

	for (const resource of resources) {
		const parent = textOf(resource.parentId);
		const held = children.get(parent) ?? [];

		held.push(resource);
		children.set(parent, held);
	}

	const seen = new Set<string>();
	const visit = (parent: string, around: Around) => {
		const items = (children.get(parent) ?? []).toSorted(
			(a, b) => Number(a.metaSortKey ?? 0) - Number(b.metaSortKey ?? 0),
		);

		for (const item of items) {
			const id = textOf(item._id);
			const kind = textOf(item._type);

			// one that is inside itself is gone over once
			if (seen.has(id)) continue;
			if (id !== '') seen.add(id);

			if (kind === 'request')
				read.drafts.push(readRequest(item, around, read.skipped));
			else if (kind === 'request_group') {
				Object.assign(
					read.variables,
					flatten(item.environment, read.skipped),
				);
				visit(id, inside(around, item));
			} else if (/^(?:grpc|socketio|websocket)_request$/u.test(kind))
				read.skipped.add('protocol', textOf(item.name));
		}
	};

	for (const top of workspaces)
		visit(textOf(top._id), {
			auth: {},
			folders: workspaces.length > 1 ? [textOf(top.name)] : [],
			headers: [],
		});
	// what is in nothing that is there: a part of a workspace alone
	for (const parent of children.keys())
		if (!ids.has(parent))
			visit(parent, { auth: {}, folders: [], headers: [] });

	const environments = resources.filter(
		({ _type }) => _type === 'environment',
	);
	const isBase = ({ parentId }: Plain) =>
		!environments.some(({ _id }) => _id === parentId);
	const base: Environment = { name: '', variables: {} };

	for (const { data, name } of environments.filter(isBase)) {
		base.name ||= textOf(name);
		Object.assign(base.variables, flatten(data, read.skipped));
	}

	putEnvironments(
		read,
		base,
		environments
			.filter((environment) => !isBase(environment))
			.map(({ data, name }) => ({
				name: textOf(name),
				variables: flatten(data, read.skipped),
			})),
	);

	return read;
};

/**
 * Reads what Insomnia exports.
 *
 * @param value - what was read of its file
 *
 * @returns what it has
 */
export const readInsomnia = (value: unknown): Collected => {
	const root = objectOf(value);

	return Array.isArray(root.resources) ? readV4(root) : readV5(root);
};
