import { type HttpConfig, type SecretInfo } from '../../../ipc/ipc.model.ts';
import { type HttpEntry } from './http.model.ts';

/** Who says what a variable is; the last one that does wins. */
export type VariableSource =
	'environment' | 'file' | 'global' | 'run' | 'session';

export interface TemplateVariable {
	name: string;
	source: VariableSource;
	value: string;
}

/** What may be named in a request: `{{name}}` and `{{secret:NAME}}`. */
export interface TemplateContext {
	/** The requests whose answers may be read (`{{login.response.body.$.x}}`). */
	answers: string[];
	texts: TemplateTexts;
	variables: TemplateVariable[];
	/** Null while they are not known: none is told to be missing then. */
	secrets: Array<{
		hosts: string[];
		isTemporary: boolean;
		name: string;
	}> | null;
	/** Asked for a name that there is not. */
	onCreate?: (name: string, isSecret: boolean) => void;
}

export interface TemplateTexts {
	answer: string;
	dynamic: string;
	hidden: string;
	secret: string;
	sources: Record<VariableSource, string>;
	temporary: string;
	unknown: string;
	unknownSecret: string;
	create: (name: string) => string;
	createSecret: (name: string) => string;
	sentTo: (hosts: string) => string;
}

/** The names whose value is another each time. */
export const DYNAMIC = [
	'$guid',
	'$timestamp',
	'$isoTimestamp',
	'$randomInt',
] as const;

const DYNAMIC_ALSO = new Set(['$randomUUID', '$uuid', ...DYNAMIC]);

/**
 * The variables in use, each once, with who says it: the ones of the settings, over them
 * the ones of the environment, the file, and what the runs left.
 *
 * @param from - what gives variables
 * @param from.file - the ones of the file
 * @param from.http - the settings
 * @param from.made - the names its runs will give a value to
 * @param from.session - the ones the runs left
 *
 * @returns the variables, by name
 */
export const variablesInUse = ({
	file = {},
	http,
	made = [],
	session = {},
}: {
	http: HttpConfig | undefined;
	file?: Readonly<Record<string, string>>;
	/** The names a run of the file will give a value to. */
	made?: readonly string[];
	session?: Readonly<Record<string, string>>;
}): TemplateVariable[] => {
	const environment =
		http?.environments.find(({ name }) => name === http.activeEnvironment)
			?.variables ?? {};
	const found = new Map<string, TemplateVariable>();
	const layers = [
		['run', Object.fromEntries(made.map((name) => [name, '']))],
		['global', http?.variables ?? {}],
		['environment', environment],
		['file', file],
		['session', session],
	] as const;

	for (const [source, variables] of layers)
		for (const [name, value] of Object.entries(variables))
			found.set(name, { name, source, value });

	return [...found.values()].toSorted((a, b) => a.name.localeCompare(b.name));
};

/**
 * The secrets that may be named: the ones kept, and the ones the runs got.
 *
 * @param kept - the ones kept; null while they are not known
 * @param temporary - the ones the runs got, or will get
 *
 * @returns the secrets, by name
 */
export const secretsInUse = (
	kept: readonly SecretInfo[] | null,
	temporary: readonly { allowedHosts: string[]; name: string }[],
): TemplateContext['secrets'] =>
	kept && [
		...temporary.map(({ allowedHosts, name }) => ({
			hosts: allowedHosts,
			isTemporary: true,
			name,
		})),
		...kept
			.filter(({ name }) => !temporary.some((one) => one.name === name))
			.map(({ allowedHosts, name }) => ({
				hosts: allowedHosts,
				isTemporary: false,
				name,
			})),
	];

/**
 * The host of an address, with its variables in.
 *
 * @param url - the address, as it is written
 * @param variables - what may be named in it
 *
 * @returns the host; empty while it has none
 */
export const hostOf = (
	url: string,
	variables: ReadonlyArray<{ name: string; value: string }>,
) => {
	let filled = url;

	for (let depth = 0; depth < 5; depth += 1)
		filled = filled.replaceAll(
			/\{\{\s*(?<name>[\w\-.]+)\s*\}\}/gu,
			(whole: string, name: string) =>
				variables.find((one) => one.name === name)?.value ?? whole,
		);

	const host = /^https?:\/\/(?<host>[^#/:?{}]+)/iu.exec(filled)?.groups?.host;

	return host?.toLowerCase() ?? '';
};

/** What a script gives a value to, by its name. */
const GIVEN =
	/\bpm\.(?:collectionVariables|environment|globals|variables)\.set\(\s*(?<quote>["'`])(?<name>[\w\-.]+)\k<quote>/gu;

const GIVEN_SECRET =
	/\bpm\.secrets\.set\(\s*(?<quote>["'`])(?<name>\w+)\k<quote>/gu;

/**
 * What the runs of a file will give: what its requests keep of their answers, and what
 * their scripts write. It may be named before it has a value.
 *
 * @param requests - the requests of the file
 *
 * @returns the names of the variables, and the secrets
 */
export const madeByRuns = (requests: readonly HttpEntry[]) => {
	const saves = requests.flatMap((entry) => entry.saves);
	const scripts = requests
		.flatMap(({ after, before }) => [before, after])
		.join('\n');
	const named = (pattern: RegExp) =>
		[...scripts.matchAll(pattern)].map((match) => match.groups?.name ?? '');

	return {
		secrets: [
			...saves
				.filter(({ isSecret }) => isSecret)
				.map(({ hosts, name }) => ({ allowedHosts: hosts, name })),
			...named(GIVEN_SECRET).map((name) => ({ allowedHosts: [], name })),
		],
		variables: [
			...saves
				.filter(({ isSecret }) => !isSecret)
				.map(({ name }) => name),
			...named(GIVEN),
		],
	};
};

/** What a name in a request turns out to be. */
export type Lookup =
	| { detail: string; isSecret: boolean; kind: 'unknown'; name: string }
	| { detail: string; kind: 'known'; title: string }
	| { detail: string; kind: 'secret'; title: string };

/**
 * Says what is behind a name between braces.
 *
 * @param written - what is between them
 * @param context - what may be named
 *
 * @returns what it is
 */
export const lookUp = (written: string, context: TemplateContext): Lookup => {
	const { secrets, texts, variables } = context;
	const name = written.trim();
	const secretName = name.startsWith('secret:')
		? name.slice('secret:'.length).trim()
		: undefined;

	if (secretName !== undefined) {
		const secret = secrets?.find((one) => one.name === secretName);

		if (secrets && !secret)
			return {
				detail: texts.unknownSecret,
				isSecret: true,
				kind: 'unknown',
				name: secretName,
			};

		return {
			kind: 'secret',
			title: secretName,
			detail: [
				secret?.isTemporary ? texts.temporary : texts.hidden,
				...(secret && secret.hosts.length > 0
					? [texts.sentTo(secret.hosts.join(', '))]
					: []),
			].join(' · '),
		};
	}

	const variable = variables.find((one) => one.name === name);

	if (variable) {
		const isSecret = /^\{\{\s*secret:/u.test(variable.value);

		return {
			detail: texts.sources[variable.source],
			kind: isSecret ? 'secret' : 'known',
			title: isSecret ? texts.hidden : variable.value || name,
		};
	}

	if (DYNAMIC_ALSO.has(name))
		return { detail: texts.dynamic, kind: 'known', title: name };

	const answer = /^(?<id>.+)\.response\.(?:body|headers\.)/u.exec(name)
		?.groups?.id;

	if (answer !== undefined && context.answers.includes(answer))
		return { detail: texts.answer, kind: 'known', title: answer };

	return { detail: texts.unknown, isSecret: false, kind: 'unknown', name };
};

/** Something to put between braces. */
export interface TemplateOption {
	/** What is said beside it. */
	detail: string;
	kind: 'answer' | 'create' | 'dynamic' | 'secret' | 'variable';
	label: string;
	create?: { isSecret: boolean; name: string };
	/** What is written; nothing for what asks to create one. */
	insert?: string;
}

/**
 * What a name that is being typed after `{{` or `[[` may be: always written `{{name}}`.
 *
 * @param typed - what was typed of it
 * @param context - what may be named
 *
 * @returns the options, the closest ones first
 */
export const optionsFor = (
	typed: string,
	context: TemplateContext,
): TemplateOption[] => {
	const { answers, secrets, texts, variables } = context;
	const isSecret = /^secret:/iu.test(typed.trim());
	const name = typed.trim().replace(/^secret:\s*/iu, '');
	const wanted = name.toLowerCase();
	// a secret is named in capitals, however it is typed
	const secretName = name.toUpperCase().replaceAll(/[^0-9A-Z]+/gu, '_');
	const all: TemplateOption[] = [
		...(isSecret ? [] : variables).map((one): TemplateOption => ({
			detail: [
				/^\{\{\s*secret:/u.test(one.value) ? texts.hidden : one.value,
				texts.sources[one.source],
			]
				.filter(Boolean)
				.join(' · '),
			insert: `{{${one.name}}}`,
			kind: 'variable',
			label: one.name,
		})),
		...(secrets ?? []).map((one): TemplateOption => ({
			detail: one.isTemporary ? texts.temporary : texts.secret,
			insert: `{{secret:${one.name}}}`,
			kind: 'secret',
			label: one.name,
		})),
		...(isSecret ? [] : answers).map((id): TemplateOption => ({
			detail: texts.answer,
			insert: `{{${id}.response.body.$.}}`,
			kind: 'answer',
			label: `${id}.response.body`,
		})),
		...(isSecret ? [] : DYNAMIC).map((id): TemplateOption => ({
			detail: texts.dynamic,
			insert: `{{${id}}}`,
			kind: 'dynamic',
			label: id,
		})),
	];
	const found = all.filter(({ label }) =>
		label.toLowerCase().includes(wanted),
	);
	const starts = found.filter(({ label }) =>
		label.toLowerCase().startsWith(wanted),
	);
	const isThere = all.some(({ label }) => label === name);

	return [
		...starts,
		...found.filter((option) => !starts.includes(option)),
		...(context.onCreate && /^[\w\-.]+$/u.test(name) && !isThere
			? [
					...(isSecret
						? []
						: [
								{
									create: { isSecret: false, name },
									detail: '',
									kind: 'create',
									label: texts.create(name),
								} satisfies TemplateOption,
							]),
					{
						create: { isSecret: true, name: secretName },
						detail: '',
						kind: 'create',
						label: texts.createSecret(secretName),
					} satisfies TemplateOption,
				]
			: []),
	];
};
