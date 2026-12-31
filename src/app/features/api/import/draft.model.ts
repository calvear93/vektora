import { type HeaderChange } from '../../viewers/http/http-edit.model.ts';
import { writeRequest } from '../../viewers/http/http-write.model.ts';
import {
	linesOf,
	oneLine,
	parseHttpFile,
} from '../../viewers/http/http.model.ts';
import { DYNAMIC } from '../../viewers/http/template.model.ts';
import {
	type FoundSecret,
	isCredentialName,
	SecretKeeper,
} from './credentials.model.ts';
import { before } from './plain.model.ts';

/** Why something of what is imported is not made. The interface says it in words. */
export type SkipReason =
	/** A picture, a style or a script of a page. */
	| 'asset'
	/** A way to say who asks that a request does not have here. */
	| 'authentication'
	/** Headers a client writes by itself. */
	| 'automaticHeader'
	/** A body with a type, or with bytes, that a text does not hold. */
	| 'body'
	/** What a server calls by itself: callbacks and webhooks. */
	| 'callback'
	/** A name whose value is another each time, that there is not here. */
	| 'dynamicName'
	/** A method the broker does not send. */
	| 'method'
	/** A `$ref` that leads nowhere in the file. */
	| 'missingRef'
	/** It says no server: the address is one to be changed. */
	| 'noServer'
	/** Another server of the same API: the first one is used. */
	| 'otherServer'
	/** A request of a kind that is not one of HTTP. */
	| 'protocol'
	/** A `$ref` to another file or site: nothing is fetched. */
	| 'remoteRef'
	/** A request that is there more than once. */
	| 'repeated'
	/** A script for a program that is not this one, or that cannot be written. */
	| 'script'
	/** A value shorter than what may be kept as a secret: it is to be written. */
	| 'shortSecret'
	/** A tag that works a value out, that there is not here. */
	| 'template'
	| 'tooLarge'
	| 'tooManyRequests'
	| 'tooManySecrets'
	/** It would be read as another thing in a `.http` file. */
	| 'unwritable';

/** Something that is not made, and how many times it is so. It never has a value. */
export interface Skipped {
	count: number;
	reason: SkipReason;
	what: string;
}

/** A request on its way to a file. */
export interface Draft {
	after: string;
	before: string;
	body: string | null;
	/** The headers and parameters that say who asks, however they are called. */
	credentials: string[];
	/** The folders it is in, from the outside. */
	folders: string[];
	headers: HeaderChange[];
	method: string;
	offParams: string[];
	title: string;
	url: string;
}

export interface ImportedEnvironment {
	name: string;
	variables: Record<string, string>;
}

/** What is read of a file, before its credentials are taken out. */
export interface Collected {
	drafts: Draft[];
	environments: ImportedEnvironment[];
	name: string;
	/** The variables that are said to be secret. */
	secretNames: Set<string>;
	skipped: SkipList;
	variables: Record<string, string>;
}

export interface ImportedRequest {
	method: string;
	title: string;
	url: string;
}

/** A file that would be made. */
export interface ImportedFile {
	/** Its name, with no folder: letters, digits and `-`, and `.http`. */
	name: string;
	requests: ImportedRequest[];
	text: string;
}

/** What an import would make. Nothing of it is written nor kept yet. */
export interface ImportPlan {
	/** Sets of values, to be made as environments: the file does not have them. */
	environments: ImportedEnvironment[];
	files: ImportedFile[];
	name: string;
	secrets: FoundSecret[];
	skipped: Skipped[];
	/** The variables the files say. */
	variables: Record<string, string>;
}

export interface ImportOptions {
	/** Whether each folder has a file of its own. */
	split?: boolean;
	/** The names of the secrets there are. */
	takenSecrets?: readonly string[];
}

const MOST_REQUESTS = 5000;
const MOST_BODY = 1_000_000;
const MOST_SKIPPED = 200;
/** A variable that names itself many times grows each time it is put in. */
const MOST_FILLED = 4_000_000;
/** The shortest value the store of secrets takes. */
const SHORTEST = 8;

const METHODS = new Set([
	'DELETE',
	'GET',
	'HEAD',
	'OPTIONS',
	'PATCH',
	'POST',
	'PUT',
]);

/** What is left out, each thing once. */
export class SkipList {
	add(reason: SkipReason, what: string, count = 1) {
		// an address may say who asks, and a name may have anything
		const plain = before(oneLine(what), '?')
			.slice(0, 1000)
			.replace(/(?<=:\/\/)[^/@]*@/u, '')
			.slice(0, 200);
		const key = `${reason} ${plain}`;
		const held = this.#held.get(key);

		if (held) held.count += count;
		else if (this.#held.size < MOST_SKIPPED)
			this.#held.set(key, { count, reason, what: plain });
	}

	readonly #held = new Map<string, Skipped>();

	get all() {
		return [...this.#held.values()];
	}
}

/**
 * Starts what is read of a file.
 *
 * @param name - what the collection is called
 *
 * @returns it, with nothing in it
 */
export const collected = (name: string): Collected => ({
	drafts: [],
	environments: [],
	name: oneLine(name).trim().slice(0, 100) || 'collection',
	secretNames: new Set(),
	skipped: new SkipList(),
	// one called as something every object has is still only a name
	variables: Object.create(null) as Record<string, string>,
});

/**
 * Starts a request.
 *
 * @param draft - what is known of it
 *
 * @returns it, with the rest empty
 */
export const draftOf = (
	draft: Partial<Draft> & Pick<Draft, 'method' | 'title' | 'url'>,
): Draft => ({
	after: '',
	before: '',
	body: null,
	credentials: [],
	folders: [],
	headers: [],
	offParams: [],
	...draft,
});

/** What says who asks, in the place where its program puts it. */
export interface AuthPlace {
	header?: [name: string, value: string];
	/** A parameter of the address, as `name=value`. */
	param?: string;
}

/**
 * What the header or the parameter that says who asks is called.
 *
 * @param auth - where it is
 *
 * @returns its name; none when nobody asks
 */
export const authNames = ({ header, param }: AuthPlace) =>
	[header?.[0], param?.split('=', 1).join('')].filter(
		(name) => name !== undefined,
	);

/** The parameters of a request, and which of them are not sent. */
export type Param = Readonly<{ isOff: boolean; text: string }>;

/**
 * Puts the parameters of a request after its address.
 *
 * @param url - the address
 * @param params - the parameters
 *
 * @returns the address with the ones that are sent, and the ones that are not
 */
export const withParams = (url: string, params: readonly Param[]) => {
	const query = params
		.filter(({ isOff }) => !isOff)
		.map(({ text }) => text)
		.join('&');
	const mark = url.includes('?') ? '&' : '?';

	return {
		offParams: params.filter(({ isOff }) => isOff).map(({ text }) => text),
		url: query === '' ? url : [url, mark, query].join(''),
	};
};

/**
 * Whether a request sends a header.
 *
 * @param headers - its headers
 * @param name - the header, in small letters
 *
 * @returns whether it does
 */
export const sends = (headers: readonly HeaderChange[], name: string) =>
	headers.some(
		(header) => !header.isOff && header.name.toLowerCase() === name,
	);

/**
 * A name a variable may have in a file.
 *
 * @param name - what it is called
 *
 * @returns it, with `-` for what cannot be in it
 */
export const variableName = (name: string) =>
	name
		.slice(0, 200)
		.split(/[^\p{L}\p{N}\-._]+/u)
		.filter(Boolean)
		.join('-')
		.slice(0, 100);

const NAMED = /\{\{(?<name>[^{}]*)\}\}/gu;
const KNOWN_NAMES = new Set<string>([...DYNAMIC, '$randomUUID', '$uuid']);

/** Names each variable of a text as the file does. */
const tidyNames = (text: string, skipped: SkipList) =>
	text.replaceAll(NAMED, (whole: string, name: string) => {
		const plain = name.trim();

		if (plain.startsWith('$')) {
			if (!KNOWN_NAMES.has(plain)) skipped.add('dynamicName', plain);

			return whole;
		}
		if (/^secret:|\.response\./u.test(plain)) return whole;

		const next = variableName(plain);

		return next === '' ? whole : `{{${next}}}`;
	});

/** Changes every text of a request. */
const mapTexts = (draft: Draft, change: (text: string) => string): Draft => ({
	...draft,
	after: change(draft.after),
	before: change(draft.before),
	body: draft.body === null ? null : change(draft.body),
	folders: draft.folders.map(change),
	offParams: draft.offParams.map(change),
	title: change(draft.title),
	url: change(draft.url),
	headers: draft.headers.map((header) => ({
		...header,
		name: change(header.name),
		value: change(header.value),
	})),
});

/** Takes the credentials of a request out. */
const mask = (draft: Draft, keeper: SecretKeeper): Draft => {
	const { authorization, url } = keeper.url(draft.url, draft.credentials);
	const type =
		draft.headers.find(
			({ isOff, name }) =>
				!isOff && name.toLowerCase() === 'content-type',
		)?.value ?? '';
	const headers = draft.headers.map((header) => ({
		...header,
		value: keeper.header(
			header.name,
			header.value,
			draft.credentials.includes(header.name),
		),
	}));
	if (authorization !== null && !sends(headers, 'authorization'))
		headers.unshift({
			isOff: false,
			name: 'Authorization',
			value: authorization,
		});

	return mapTexts(
		{
			...draft,
			after: keeper.script(draft.after),
			before: keeper.script(draft.before),
			body: draft.body === null ? null : keeper.body(draft.body, type),
			headers,
			offParams: draft.offParams.map((param) => keeper.pairs(param)),
			url,
		},
		(text) => keeper.text(text),
	);
};

const maskVariables = (
	variables: Readonly<Record<string, string>>,
	secretNames: ReadonlySet<string>,
	keeper: SecretKeeper,
) =>
	Object.fromEntries(
		Object.entries(variables).map(([name, value]) => {
			const isNamed = value.includes('{{');

			if (secretNames.has(name) && !isNamed)
				return [
					name,
					value === '' ? keeper.ask(name) : keeper.keep(value, name),
				];
			if (isCredentialName(name))
				return [name, keeper.value(value, name)];

			// an address with a password before its host, of a base of data as well
			const plain = value.replace(
				/(?<=^[a-z][\d+\-.a-z]*:\/\/[^/:@]*:)[^/@]+(?=@)/iu,
				(password) => keeper.value(password, `${name}_password`),
			);

			return [name, keeper.text(plain)];
		}),
	);

const same = (written: string, asked: string) =>
	linesOf(written).join('\n').trim() === linesOf(asked).join('\n').trim();

/** A request in its text; without what cannot be written, which is told. */
const write = (draft: Draft, skipped: SkipList) => {
	const title = [...draft.folders, draft.title]
		.map((part) => part.trim())
		.filter(Boolean)
		.join(' / ');
	const attempt = (change: Partial<Draft>) => {
		const request = { ...draft, ...change, title };
		const text = writeRequest(request);
		const { requests, variables } = parseHttpFile(text);
		const [read] = requests;

		return read &&
			requests.length === 1 &&
			Object.keys(variables).length === 0 &&
			read.method === draft.method &&
			same(read.body ?? '', request.body ?? '') &&
			same(read.before, request.before) &&
			same(read.after, request.after)
			? text
			: null;
	};
	const whole = attempt({});

	if (whole !== null) return whole;

	const plain = attempt({ after: '', before: '' });

	if (plain !== null) {
		skipped.add('script', title);

		return plain;
	}

	skipped.add('unwritable', title);

	return (
		attempt({ body: null }) ??
		attempt({ after: '', before: '', body: null })
	);
};

/** Names no file may have in Windows. */
const RESERVED = /^(?:aux|con|nul|prn|com\d|lpt\d)$/u;

const fileName = (name: string, taken: ReadonlySet<string>) => {
	const slug =
		name
			.toLowerCase()
			.replaceAll(/[^\p{L}\p{N}]+/gu, '-')
			.replaceAll(/^-|-$/gu, '')
			.slice(0, 60) || 'collection';
	const base = RESERVED.test(slug) ? `${slug}-api` : slug;
	let next = base;

	for (let count = 2; taken.has(`${next}.http`); count += 1)
		next = `${base}-${count}`;

	return `${next}.http`;
};

/** Fills the variables of a text, to know where it goes. */
const fill = (text: string, variables: Readonly<Record<string, string>>) => {
	let filled = text;

	for (let depth = 0; depth < 5 && filled.length < MOST_FILLED; depth += 1)
		filled = filled.replaceAll(NAMED, (whole: string, name: string) =>
			Object.hasOwn(variables, name.trim())
				? (variables[name.trim()] ?? whole)
				: whole,
		);

	return filled;
};

const hostOf = (url: string) => {
	const host = URL.canParse(url) ? new URL(url).hostname : '';

	// what is not known yet, or is no name of a host, is no place to send a secret to
	return /^[\da-z](?:[\d\-.a-z]*[\da-z])?$/iu.test(host) ? host : null;
};

/** Says where each secret may go: to the hosts of the requests that name it. */
const findHosts = (
	drafts: readonly Draft[],
	secrets: readonly FoundSecret[],
	sets: ReadonlyArray<Readonly<Record<string, string>>>,
) => {
	const byName = new Map(secrets.map((secret) => [secret.name, secret]));
	const allow = (text: string, host: string) => {
		for (const match of text.matchAll(/\{\{secret:(?<name>\w+)\}\}/gu)) {
			const hosts = byName.get(match.groups?.name ?? '')?.hosts;

			if (hosts && !hosts.includes(host)) hosts.push(host);
		}
	};

	for (const draft of drafts)
		for (const variables of sets) {
			const host = hostOf(fill(draft.url, variables));

			if (host !== null)
				allow(
					fill(
						[
							draft.url,
							draft.body ?? '',
							draft.before,
							draft.after,
							...draft.headers.map(({ value }) => value),
							...draft.offParams,
						].join('\n'),
						variables,
					),
					host,
				);
		}
};

const environmentName = (name: string, taken: readonly string[]) => {
	const base =
		name
			.slice(0, 200)
			.split(/[^\w\-.]+/u)
			.filter(Boolean)
			.join('-')
			.slice(0, 28) || 'environment';
	let next = base;

	for (let count = 2; taken.includes(next); count += 1)
		next = `${base}-${count}`;

	return next;
};

const renamed = (
	variables: Readonly<Record<string, string>>,
	skipped: SkipList,
) =>
	Object.fromEntries(
		Object.entries(variables)
			.map(([name, value]): [string, string] => [
				variableName(name),
				oneLine(tidyNames(value, skipped)).trim(),
			])
			.filter(([name]) => name !== ''),
	);

/** The requests that can be made, with their names as a file has them. */
const usable = ({ drafts, skipped }: Collected) => {
	if (drafts.length > MOST_REQUESTS)
		skipped.add(
			'tooManyRequests',
			String(MOST_REQUESTS),
			drafts.length - MOST_REQUESTS,
		);

	return drafts.slice(0, MOST_REQUESTS).flatMap((draft) => {
		const method = draft.method.trim().toUpperCase();

		if (!METHODS.has(method)) {
			skipped.add('method', `${method} ${draft.title}`);

			return [];
		}

		const isLarge = (draft.body?.length ?? 0) > MOST_BODY;

		if (isLarge) skipped.add('tooLarge', draft.title);

		return [
			mapTexts(
				{ ...draft, body: isLarge ? null : draft.body, method },
				(text) => tidyNames(text, skipped),
			),
		];
	});
};

interface Group {
	requests: ImportedRequest[];
	texts: string[];
}

/** The texts of the requests, by the file they go in: the empty name is the one of all. */
const groupOf = (
	drafts: readonly Draft[],
	isSplit: boolean,
	skipped: SkipList,
) => {
	const groups = new Map<string, Group>();

	for (const draft of drafts) {
		const [folder = ''] = isSplit ? draft.folders : [];
		const text = write(
			folder === ''
				? draft
				: { ...draft, folders: draft.folders.slice(1) },
			skipped,
		);

		if (text === null) continue;

		const group = groups.get(folder) ?? { requests: [], texts: [] };
		const { method, title, url } = draft;

		group.texts.push(text);
		group.requests.push({ method, title, url });
		groups.set(folder, group);
	}

	return groups;
};

/**
 * Makes the plan of an import out of what was read: its credentials go to secrets, and
 * the rest to the text of one file, or of one for each folder.
 *
 * @param read - what was read
 * @param options - how it is made
 *
 * @returns the plan; nothing is written
 */
export const planOf = (
	read: Collected,
	{ split = false, takenSecrets = [] }: ImportOptions,
): ImportPlan => {
	const { skipped } = read;
	const keeper = new SecretKeeper(read.name, takenSecrets);
	const secretNames = new Set([...read.secretNames].map(variableName));
	const environments: ImportedEnvironment[] = [];

	for (const { name, variables } of read.environments)
		environments.push({
			name: environmentName(
				name,
				environments.map((one) => one.name),
			),
			variables: maskVariables(
				renamed(variables, skipped),
				secretNames,
				keeper,
			),
		});

	let variables = maskVariables(
		renamed(read.variables, skipped),
		secretNames,
		keeper,
	);
	const known = (text: string) => keeper.known(text);
	// all of them first: what one says of a value may be plain in another
	const drafts = usable(read)
		.map((draft) => mask(draft, keeper))
		.map((draft) => mapTexts(draft, known));
	const knownIn = (held: Readonly<Record<string, string>>) =>
		Object.fromEntries(
			Object.entries(held).map(([name, value]) => [name, known(value)]),
		);

	variables = knownIn(variables);
	for (const environment of environments)
		environment.variables = knownIn(environment.variables);

	const { secrets } = keeper;

	findHosts(drafts, secrets, [
		variables,
		...environments.map((one) => ({ ...variables, ...one.variables })),
	]);
	if (keeper.left > 0) skipped.add('tooManySecrets', '', keeper.left);
	for (const secret of secrets)
		if (secret.value !== '' && secret.value.length < SHORTEST) {
			skipped.add('shortSecret', secret.name);
			secret.value = '';
		}

	const groups = groupOf(drafts, split, skipped);
	const head = Object.entries(variables)
		.map(([name, value]) => `@${name} = ${value}`.trimEnd())
		.join('\n');
	const names = new Set<string>();

	return {
		environments,
		name: known(read.name),
		secrets,
		skipped: skipped.all.map((one) => ({ ...one, what: known(one.what) })),
		variables,
		files: [...groups].map(([folder, { requests, texts }]) => {
			const name = fileName(known(folder || read.name), names);

			names.add(name);

			return {
				name,
				requests,
				text: [...(head === '' ? [] : [head]), ...texts]
					.map((text) => text.trimEnd())
					.join('\n\n')
					.concat('\n'),
			};
		}),
	};
};
