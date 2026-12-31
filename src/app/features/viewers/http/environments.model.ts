import {
	type HttpConfig,
	type HttpEnvironment,
} from '../../../ipc/ipc.model.ts';

/** Where the draft of a request that is in no file yet starts. */
export const NEW_REQUEST = '### New request\nGET https://example.com\n';

/**
 * Whether a text may be the name of an environment: letters, digits, `-`, `_` and `.`.
 *
 * @param name - the name
 *
 * @returns whether it is one
 */
export const isEnvironmentName = (name: string) =>
	/^[\w\-.]{1,32}$/u.test(name);

export interface ReadVariables {
	/** The lines that are not `name = value`. */
	bad: string[];
	variables: Record<string, string>;
}

/**
 * Reads the values of an environment as a person writes them: `name = value`, one per
 * line. Empty lines and the ones that start with `#` say nothing.
 *
 * @param text - what was written
 *
 * @returns the values, and the lines that could not be read
 */
export const parseVariables = (text: string): ReadVariables => {
	const read: ReadVariables = { bad: [], variables: {} };

	for (const raw of text.replaceAll('\r\n', '\n').split('\n')) {
		const line = raw.trim();

		if (line === '' || line.startsWith('#')) continue;

		const cut = line.indexOf('=');
		const name = cut === -1 ? '' : line.slice(0, cut).trim();

		if (/^[\w\-.]+$/u.test(name))
			read.variables[name] = line.slice(cut + 1).trim();
		else read.bad.push(line);
	}

	return read;
};

/**
 * The values of an environment, as a person writes them.
 *
 * @param variables - the values
 *
 * @returns one `name = value` per line, by name
 */
export const formatVariables = (variables: Record<string, string>) =>
	Object.entries(variables)
		.toSorted(([a], [b]) => a.localeCompare(b))
		.map(([name, value]) => `${name} = ${value}`)
		.join('\n');

/** What is wrong with an environment as it was written; nothing when it can be kept. */
export type EnvironmentProblem = 'name' | 'taken' | 'variables';

/**
 * Says what keeps an environment from being kept.
 *
 * @param environment - what was written
 * @param environment.name - its name
 * @param environment.bad - the lines of its values that could not be read
 * @param environment.taken - the names of the other environments
 *
 * @returns the first problem, or nothing
 */
export const environmentProblem = ({
	bad,
	name,
	taken,
}: {
	bad: readonly string[];
	name: string;
	taken: readonly string[];
}): EnvironmentProblem | null => {
	if (!isEnvironmentName(name)) return 'name';
	if (taken.includes(name)) return 'taken';
	if (bad.length > 0) return 'variables';

	return null;
};

/**
 * Keeps an environment: over the one it was, or as a new one at the end. An active
 * environment that is renamed stays the active one.
 *
 * @param http - the environments there are
 * @param environment - the one to keep
 * @param was - the name it had; none for a new one
 *
 * @returns the environments with it
 */
export const putEnvironment = (
	http: HttpConfig,
	environment: HttpEnvironment,
	was?: string,
): HttpConfig => ({
	...http,
	activeEnvironment:
		was !== undefined && http.activeEnvironment === was
			? environment.name
			: http.activeEnvironment,
	environments:
		was === undefined
			? [...http.environments, environment]
			: http.environments.map((one) =>
					one.name === was ? environment : one,
				),
});

/**
 * Takes an environment away. With the active one gone, none is active.
 *
 * @param http - the environments there are
 * @param name - the one to take away
 *
 * @returns the environments without it
 */
export const dropEnvironment = (
	http: HttpConfig,
	name: string,
): HttpConfig => ({
	...http,
	environments: http.environments.filter((one) => one.name !== name),
	activeEnvironment:
		http.activeEnvironment === name ? '' : http.activeEnvironment,
});

/*
 * A value of an environment that is a secret: the environment keeps only the name it
 * has in the store of the system, written `{{secret:NAME}}`; the value is there.
 */

/** A value of an environment, as the person edits it. */
export interface VariableRow {
	/** What tells this row from the others while it is edited. */
	id: string;
	/** Whether a command may be given it (`vektora run`); only for a secret. */
	allowRun: boolean;
	/** The hosts it may be sent to, as written; only for a secret. */
	hosts: string;
	isSecret: boolean;
	name: string;
	/** The name it is kept by in the store of the system; empty before it is. */
	secretName: string;
	/** What was written; for a secret that is kept, empty to leave it as it is. */
	value: string;
}

/** What may be known of a secret here: never its value. */
export interface KnownSecret {
	allowedHosts: string[];
	allowRun: boolean;
	name: string;
}

/** A secret to keep, with its value when one was written. */
export interface SecretToKeep {
	secret: KnownSecret & { note: string };
	value?: string;
}

/** What keeping an environment takes. */
export interface EnvironmentPlan {
	/** The secrets that are no longer values of it: forgotten. */
	drop: string[];
	keep: SecretToKeep[];
	/** Its values, the secret ones by reference. */
	variables: Record<string, string>;
}

/** What is wrong with the values of an environment; `name` says which one. */
export interface RowProblem {
	name: string;
	problem: 'host' | 'hosts' | 'value' | 'variableName' | 'variableTaken';
}

const SECRET_REFERENCE =
	/^\{\{\s*secret:\s*(?<name>[A-Z][0-9A-Z_]{0,63})\s*\}\}$/u;
const SECRET_NAME_MAX = 60;
const MIN_SECRET = 8;

/**
 * The secret a value stands for, when it is `{{secret:NAME}}` and nothing else.
 *
 * @param value - a value of an environment
 *
 * @returns the name of the secret, or `null` for a plain value
 */
export const secretOf = (value: string) =>
	SECRET_REFERENCE.exec(value.trim())?.groups?.name ?? null;

/**
 * How an environment writes a value that is a secret.
 *
 * @param name - the name of the secret
 *
 * @returns the reference
 */
export const secretReference = (name: string) => `{{secret:${name}}}`;

/**
 * The secrets the environments keep values in.
 *
 * @param http - the environments there are
 *
 * @returns their names
 */
export const environmentSecrets = (http: HttpConfig | undefined) =>
	[
		{ variables: http?.variables ?? {} },
		...(http?.environments ?? []),
	].flatMap(({ variables }) =>
		Object.values(variables).flatMap((value) => secretOf(value) ?? []),
	);

/**
 * The name a value of an environment is kept by as a secret: its environment and its
 * name, in capitals, and a number after them when that is taken.
 *
 * @param environment - the name of the environment; empty for all of them
 * @param variable - the name of the value
 * @param taken - the names of the secrets there are
 *
 * @returns a name no other secret has
 */
export const secretNameFor = (
	environment: string,
	variable: string,
	taken: readonly string[],
) => {
	const words = `${environment}_${variable}`
		.toUpperCase()
		.split(/[^0-9A-Z]+/u)
		.filter(Boolean)
		.join('_');
	const base = (/^[A-Z]/u.test(words) ? words : `V_${words}`).slice(
		0,
		SECRET_NAME_MAX,
	);
	let name = base;

	for (let count = 2; taken.includes(name); count += 1)
		name = `${base}_${count}`;

	return name;
};

/**
 * The values of an environment as rows to edit, by name.
 *
 * @param environment - the environment
 * @param secrets - what is known of the secrets there are
 *
 * @returns its rows
 */
export const rowsOf = (
	environment: HttpEnvironment,
	secrets: readonly KnownSecret[],
): VariableRow[] =>
	Object.entries(environment.variables)
		.toSorted(([a], [b]) => a.localeCompare(b))
		.map(([name, value]) => {
			const secretName = secretOf(value);
			const secret = secrets.find((one) => one.name === secretName);

			return {
				id: name,
				allowRun: secret?.allowRun ?? false,
				hosts: secret?.allowedHosts.join(', ') ?? '',
				isSecret: secretName !== null,
				name,
				secretName: secretName ?? '',
				value: secretName === null ? value : '',
			};
		});

const hostsOf = (text: string) => [
	...new Set(
		text
			.split(/[\s,]+/u)
			.map((host) => host.trim().toLowerCase().replace(/\.$/u, ''))
			.filter(Boolean),
	),
];

const isHost = (host: string) => {
	const name = host.startsWith('*.') ? host.slice(2) : host;
	const labels = name.split('.');

	return (
		labels.every((label) =>
			/^[0-9a-z](?:[-0-9a-z]*[0-9a-z])?$/iu.test(label),
		) &&
		(!host.startsWith('*.') || labels.length > 1)
	);
};

/** The rows that say something: one with no name and no value is not there. */
const written = (rows: readonly VariableRow[]) =>
	rows
		.map((row) => ({ ...row, name: row.name.trim() }))
		.filter(({ name, value }) => name !== '' || value !== '');

/**
 * Says what keeps the values of an environment from being kept.
 *
 * @param rows - the rows, as written
 *
 * @returns the first problem and the value that has it, or nothing
 */
export const rowsProblem = (
	rows: readonly VariableRow[],
): RowProblem | null => {
	const seen = new Set<string>();

	for (const row of written(rows)) {
		const { name } = row;

		if (!/^[\w\-.]+$/u.test(name)) return { name, problem: 'variableName' };
		if (seen.has(name)) return { name, problem: 'variableTaken' };

		seen.add(name);

		if (!row.isSecret) continue;

		const hosts = hostsOf(row.hosts);

		if (hosts.length === 0) return { name, problem: 'hosts' };
		if (!hosts.every(isHost)) return { name, problem: 'host' };
		// a secret that is kept already may keep the value it has
		if (
			row.secretName === ''
				? row.value.length < MIN_SECRET
				: row.value !== '' && row.value.length < MIN_SECRET
		)
			return { name, problem: 'value' };
	}

	return null;
};

/**
 * What keeping an environment takes: its values, the secrets to keep in the store of
 * the system, and the ones that are values of it no more.
 *
 * @param environment - the name the environment is kept with; empty for the values of
 * every one
 * @param rows - its rows, as written and with nothing wrong
 * @param before - the values it had
 * @param taken - the names of the secrets there are
 *
 * @returns the plan
 */
export const environmentPlan = (
	environment: string,
	rows: readonly VariableRow[],
	before: Readonly<Record<string, string>>,
	taken: readonly string[],
): EnvironmentPlan => {
	const plan: EnvironmentPlan = { drop: [], keep: [], variables: {} };
	const names = [...taken];

	for (const row of written(rows)) {
		if (!row.isSecret) {
			plan.variables[row.name] = row.value.trim();

			continue;
		}

		const name =
			row.secretName || secretNameFor(environment, row.name, names);

		names.push(name);
		plan.variables[row.name] = secretReference(name);
		plan.keep.push({
			// kept as it was typed, spaces and all
			value: row.value === '' ? undefined : row.value,
			secret: {
				allowedHosts: hostsOf(row.hosts),
				allowRun: row.allowRun,
				name,
				note: environment ? `${environment}.${row.name}` : row.name,
			},
		});
	}

	const kept = new Set(plan.keep.map(({ secret }) => secret.name));

	plan.drop = Object.values(before)
		.flatMap((value) => secretOf(value) ?? [])
		.filter((name) => !kept.has(name));

	return plan;
};
