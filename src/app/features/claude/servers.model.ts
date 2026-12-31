/** A server as Claude writes it: what is not known of it stays as it came. */
export type ServerEntry = Record<string, unknown>;

/** A server with its name. */
export interface NamedServer {
	name: string;
	server: ServerEntry;
}

/** What is wrong with a server that is being added. */
export type ServerProblem =
	'address' | 'command' | 'empty' | 'json' | 'name' | 'shape' | 'variable';

/** A variable of a server, or a header of its address. */
export interface ServerVariable {
	id: string;
	name: string;
	/** The secret it takes its value from; empty for the value written here. */
	secret: string;
	value: string;
}

/** What the form of a server holds. */
export interface ServerForm {
	/** One argument by line: none is ever split nor joined. */
	args: string;
	command: string;
	kind: 'http' | 'sse' | 'stdio';
	name: string;
	url: string;
	variables: readonly ServerVariable[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const isServer = (value: unknown) =>
	isRecord(value) &&
	(typeof value.command === 'string' || typeof value.url === 'string');

/** An address with no kind is an error for Claude, which takes it as a command. */
const withKind = (server: ServerEntry): ServerEntry =>
	typeof server.url === 'string' && server.type === undefined
		? { type: 'http', ...server }
		: server;

/**
 * Whether Claude takes a text as the name of a server.
 *
 * @param name - the text
 *
 * @returns whether it is one
 */
export const isServerName = (name: string) => /^\w[\w-]{0,63}$/u.test(name);

/**
 * Reads the servers of what its author publishes: a file of servers, only its list, or
 * one server with no name.
 *
 * @param text - the JSON that was pasted
 * @param name - the name for one that comes with none
 *
 * @returns the servers, or what is wrong with it
 */
export const readServers = (
	text: string,
	name: string,
): ServerProblem | NamedServer[] => {
	let held: unknown;

	try {
		// some publish only the entry, `"name": { … }`, with no braces around it
		held = JSON.parse(
			/^\s*"/u.test(text) ? `{${text.replace(/,\s*$/u, '')}}` : text,
		);
	} catch {
		return 'json';
	}

	if (!isRecord(held)) return 'shape';
	if (isServer(held))
		return isServerName(name) ? [{ name, server: withKind(held) }] : 'name';

	const list = isRecord(held.mcpServers) ? held.mcpServers : held;
	const servers = Object.entries(list);

	if (servers.length === 0) return 'empty';
	if (!servers.every(([, server]) => isServer(server))) return 'shape';
	if (!servers.every(([known]) => isServerName(known))) return 'name';

	return servers.map(([known, server]) => ({
		name: known,
		server: withKind(server as ServerEntry),
	}));
};

/**
 * Makes the server a form asks for. One that takes secrets is started by the program of
 * Vektora that gives them (`vektora-cli run`): their values are in no file.
 *
 * @param form - the form
 * @param runner - that program
 *
 * @returns the server, or what is wrong with the form
 */
export const serverOf = (
	{ args, command, kind, name, url, variables }: ServerForm,
	runner: string,
): NamedServer | ServerProblem => {
	const known = variables.filter(
		({ name: variable, secret, value }) => variable || secret || value,
	);

	if (!isServerName(name)) return 'name';

	const isStdio = kind === 'stdio';
	const pattern = isStdio ? /^[a-z_]\w*$/iu : /^[\w-]+$/u;

	if (!known.every((variable) => pattern.test(variable.name)))
		return 'variable';

	const plain = Object.fromEntries(
		known
			.filter(({ secret }) => !isStdio || !secret)
			.map((variable) => [variable.name, variable.value]),
	);
	const hasPlain = Object.keys(plain).length > 0;

	if (!isStdio) {
		if (!/^https?:\/\/\S+$/u.test(url)) return 'address';

		return {
			name,
			server: { type: kind, url, ...(hasPlain && { headers: plain }) },
		};
	}
	if (!command.trim()) return 'command';

	const words = args.split(/\r?\n/u).filter((word) => word !== '');
	const secrets = known.filter(({ secret }) => secret);
	const started =
		secrets.length === 0
			? { args: words, command: command.trim() }
			: {
					args: [
						'run',
						...secrets.flatMap((variable) => [
							'--secret',
							variable.secret === variable.name
								? variable.name
								: `${variable.secret}=${variable.name}`,
						]),
						'--',
						command.trim(),
						...words,
					],
					command: runner,
				};

	return {
		name,
		server: { type: 'stdio', ...started, ...(hasPlain && { env: plain }) },
	};
};

/**
 * What will be run or asked, for a person to read before they say yes. The values of
 * its variables are not in it: only their names.
 *
 * @param server - the server
 *
 * @returns its command as it would be typed, or its address
 */
export const serverText = ({ args, command, url }: ServerEntry) => {
	if (typeof url === 'string') return url;

	return [command, ...(Array.isArray(args) ? args : [])]
		.map((word) => String(word))
		.map((word) =>
			word === '' || /[\s"]/u.test(word)
				? ['"', word.replaceAll('"', String.raw`\"`), '"'].join('')
				: word,
		)
		.join(' ');
};

/**
 * The names of the variables or the headers a server is given.
 *
 * @param server - the server
 *
 * @returns their names
 */
export const givenNames = ({ env, headers }: ServerEntry) =>
	[env, headers].flatMap((held) => (isRecord(held) ? Object.keys(held) : []));
