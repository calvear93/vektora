import {
	type DbConnection,
	type DbEngine,
	type DbError,
	type DbStep,
} from '../../ipc/ipc.model.ts';

/** What a form asks for an engine, besides its name. */
export type ConnectionField =
	| 'database'
	| 'file'
	| 'jdbc'
	| 'odbc'
	| 'password'
	| 'server'
	| 'tls'
	| 'urlPrefix'
	| 'user';

/** How the names of an engine are written in a statement. */
type Quotes = readonly [open: string, close: string];

export interface Engine {
	fields: readonly ConnectionField[];
	/** The name people know it by: the same in every language. */
	label: string;
	/** The two letters on its mark, and its accent of the kit. */
	mark: string;
	tone: string;
	/** Its usual port; 0 for one that has none. */
	port: number;
	/** The kind of file its scripts are. */
	extension: string;
	/** Whether what is written for it is SQL. */
	isSql: boolean;
	quotes: Quotes;
	/** What begins an address of it, as `postgres:`. */
	schemes: readonly string[];
	/** Whether its own session refuses to write; elsewhere, only the app does. */
	refusesWrites: boolean;
	/** The user it is usually entered with. */
	user?: string;
}

const SERVER = ['server', 'database', 'user', 'password', 'tls'] as const;

/** The engines there are, in the order they are offered. */
export const ENGINES: Readonly<Record<DbEngine, Engine>> = {
	postgres: {
		extension: 'sql',
		fields: SERVER,
		isSql: true,
		label: 'PostgreSQL',
		mark: 'Pg',
		port: 5432,
		quotes: ['"', '"'],
		refusesWrites: true,
		schemes: ['postgres:', 'postgresql:'],
		tone: 'blue',
		user: 'postgres',
	},
	sqlserver: {
		extension: 'sql',
		fields: SERVER,
		isSql: true,
		label: 'SQL Server',
		mark: 'MS',
		port: 1433,
		quotes: ['[', ']'],
		refusesWrites: false,
		schemes: ['mssql:', 'sqlserver:'],
		tone: 'pink',
		user: 'sa',
	},
	mysql: {
		extension: 'sql',
		fields: SERVER,
		isSql: true,
		label: 'MySQL / MariaDB',
		mark: 'My',
		port: 3306,
		quotes: ['`', '`'],
		refusesWrites: true,
		schemes: ['mariadb:', 'mysql:'],
		tone: 'orange',
		user: 'root',
	},
	iris: {
		extension: 'sql',
		fields: [...SERVER, 'urlPrefix'],
		isSql: true,
		label: 'InterSystems IRIS',
		mark: 'IR',
		port: 52773,
		quotes: ['"', '"'],
		refusesWrites: false,
		schemes: ['iris:'],
		tone: 'purple',
		user: '_SYSTEM',
	},
	mongodb: {
		extension: 'js',
		fields: SERVER,
		isSql: false,
		label: 'MongoDB',
		mark: 'Mo',
		port: 27_017,
		quotes: ['"', '"'],
		refusesWrites: false,
		schemes: ['mongodb+srv:', 'mongodb:'],
		tone: 'green',
	},
	redis: {
		extension: 'redis',
		fields: SERVER,
		isSql: false,
		label: 'Redis',
		mark: 'Re',
		port: 6379,
		quotes: ['"', '"'],
		refusesWrites: false,
		schemes: ['redis:', 'rediss:'],
		tone: 'pink',
	},
	sqlite: {
		extension: 'sql',
		fields: ['file'],
		isSql: true,
		label: 'SQLite',
		mark: 'Li',
		port: 0,
		quotes: ['"', '"'],
		refusesWrites: true,
		schemes: ['sqlite:'],
		tone: 'graphite',
	},
	odbc: {
		extension: 'sql',
		fields: ['odbc', 'user', 'password'],
		isSql: true,
		label: 'ODBC',
		mark: 'OD',
		port: 0,
		quotes: ['"', '"'],
		refusesWrites: false,
		schemes: [],
		tone: 'graphite',
	},
	jdbc: {
		extension: 'sql',
		fields: ['jdbc', 'user', 'password'],
		isSql: true,
		label: 'JDBC',
		mark: 'JD',
		port: 0,
		quotes: ['"', '"'],
		refusesWrites: false,
		schemes: [],
		tone: 'orange',
	},
};

/** Where the drivers of IRIS go; this app goes by its web server. */
const IRIS_DRIVER_PORT = 1972;

/** The port a connection goes to when it says none. */
export const usualPort = (
	{ driver, engine }: Pick<DbConnection, 'driver' | 'engine'>,
	isJdbc = driver === 'jdbc',
) => (engine === 'iris' && isJdbc ? IRIS_DRIVER_PORT : ENGINES[engine].port);

export const ENGINE_IDS = Object.keys(ENGINES) as DbEngine[];

/**
 * A connection with nothing said: it only reads, over a protected way.
 *
 * @param engine - what it speaks
 *
 * @returns the connection
 */
export const newConnection = (engine: DbEngine = 'postgres'): DbConnection => ({
	database: '',
	engine,
	file: '',
	host: '',
	id: crypto.randomUUID(),
	name: '',
	odbc: '',
	driver: '',
	jdbcDriver: '',
	jdbcFrom: '',
	jdbcProperties: '',
	jdbcUrl: '',
	options: {},
	port: 0,
	production: false,
	readOnly: true,
	tls: 'verify',
	urlPrefix: '',
	user: '',
	caFile: '',
	clientCert: '',
	clientKey: '',
	color: '',
	connectSeconds: 0,
	folder: '',
	idleMinutes: 0,
	initSql: '',
	sshHost: '',
	sshPort: 0,
	statementSeconds: 0,
	tlsName: '',
});

/**
 * Where a connection goes and how it is protected, as one text: what a password that is
 * kept was given for. The core has the same, and only gives the password to the same.
 *
 * @param connection - the connection
 *
 * @returns its target
 */
export const targetOf = (connection: DbConnection): string =>
	JSON.stringify([
		connection.engine,
		connection.host.trim().replaceAll(/^\[|\]$/gu, '') || 'localhost',
		connection.port || usualPort(connection),
		connection.user,
		Object.entries(connection.options).toSorted(([one], [other]) =>
			one < other ? -1 : 1,
		),
		connection.tls,
		connection.file,
		connection.odbc,
		connection.urlPrefix,
		// only what is written, as the core does: what was kept before is still good
		...(
			[
				['ca', connection.caFile],
				['cert', connection.clientCert],
				['key', connection.clientKey],
				['name', connection.tlsName],
				['ssh', connection.sshHost],
				['jdbc', connection.jdbcDriver],
				['address', connection.jdbcUrl],
				['properties', connection.jdbcProperties],
			] as const
		).flatMap(([name, value]) =>
			value.trim() ? [[name, value.trim()]] : [],
		),
	]);

/** Whether a host is this machine, where a certificate is seldom to be had. */
export const isHere = (host: string) =>
	['', '127.0.0.1', '::1', '[::1]', 'localhost'].includes(
		host.trim().toLowerCase(),
	);

const decoded = (text: string) => {
	try {
		return decodeURIComponent(text);
	} catch {
		return text;
	}
};

/** What an address says of how the way is protected; nothing when it does not. */
const tlsOf = (url: URL): DbConnection['tls'] | undefined => {
	const asked = (
		url.searchParams.get('sslmode') ??
		url.searchParams.get('ssl') ??
		url.searchParams.get('tls') ??
		''
	).toLowerCase();

	if (['disable', 'false'].includes(asked)) return 'off';
	if (['allow', 'prefer', 'require'].includes(asked)) return 'insecure';
	if (url.protocol === 'rediss:' || url.protocol === 'mongodb+srv:')
		return 'verify';

	return asked ? 'verify' : undefined;
};

/** The options of an address that are kept, by the name an address gives them. */
const KEPT = {
	authmechanism: 'authMechanism',
	authsource: 'authSource',
	currentschema: 'schema',
	directconnection: 'direct',
	replicaset: 'replicaSet',
} as const;

/**
 * The ports of the superserver of IRIS: what its drivers speak to. This client goes by
 * its web server, which is at another port.
 */
export const IRIS_SUPERSERVER_PORTS: readonly number[] = [1972, 51_773, 56_773];

/** A path without the bars it ends with. */
const trimEnd = (path: string) => {
	let end = path.length;

	while (end > 0 && path[end - 1] === '/') end--;

	return path.slice(0, end);
};

/**
 * What the address of the web of IRIS says of a connection: the one of its Management
 * Portal or of its API, as a browser has it. What is before its applications (`/csp`,
 * `/api`) is where its web server has it.
 *
 * @example
 * ```ts
 * readWebAddress('https://iris.test/dev/csp/sys/UtilHome.csp?$NAMESPACE=APP');
 * // { database: 'APP', host: 'iris.test', port: 443, tls: 'verify', urlPrefix: '/dev' }
 * ```
 *
 * @param text - what was pasted or written
 *
 * @returns what it says; nothing when it is not an address of the web
 */
export const readWebAddress = (
	text: string,
): Partial<DbConnection> | undefined => {
	const given = text.trim();

	if (!/^https?:\/\//iu.test(given)) return undefined;

	const url = URL.parse(given);

	if (!url?.hostname) return undefined;

	const isSecure = url.protocol === 'https:';
	const at = url.pathname.search(/\/(?:api|csp|isc)(?:\/|$)/iu);
	const namespace =
		url.searchParams.get('$NAMESPACE') ??
		/\/api\/atelier\/v\d+\/(?<namespace>[^/]+)/iu.exec(url.pathname)?.groups
			?.namespace;

	return {
		host: url.hostname.replace(/^\[|\]$/gu, ''),
		port: Number(url.port) || (isSecure ? 443 : 80),
		tls: isSecure ? 'verify' : 'off',
		urlPrefix: trimEnd(
			at === -1 ? url.pathname : url.pathname.slice(0, at),
		),
		...(namespace && { database: decoded(namespace) }),
	};
};

/**
 * Reads an address as programs write it (`postgres://ana:word@db:5432/shop`).
 *
 * @param text - what was pasted
 *
 * @returns what it says of a connection, and its password apart; nothing when it is not
 * the address of a database
 */
export const readAddress = (
	text: string,
): { change: Partial<DbConnection>; password: string } | undefined => {
	const given = text.trim().replace(/^jdbc:/iu, '');
	const engine = ENGINE_IDS.find((id) =>
		ENGINES[id].schemes.some((scheme) =>
			given.toLowerCase().startsWith(scheme),
		),
	);

	if (!engine) return undefined;
	if (engine === 'sqlite')
		return {
			change: { engine, file: given.replace(/^sqlite:(?:\/\/)?/iu, '') },
			password: '',
		};

	// one of several hosts is not an address for a browser: they are set apart first
	const parts =
		/^(?<scheme>[^:]+):\/\/(?:(?<who>[^/@]*)@)?(?<hosts>[^/?]*)(?<rest>(?:[/?].*)?)$/u.exec(
			given,
		)?.groups;

	if (!parts) return undefined;

	const hosts = parts.hosts!;
	const isMany = hosts.includes(',');
	// as one of the web: how the others are read depends on the browser
	const url = URL.parse(
		`http://${isMany ? 'many' : hosts || 'localhost'}${parts.rest!}`,
	);

	if (!url) return undefined;

	const [user = '', ...secret] = (parts.who ?? '').split(':');
	const isSrv = parts.scheme!.toLowerCase() === 'mongodb+srv';
	const options: Record<string, string> = isSrv ? { srv: 'true' } : {};

	for (const [name, value] of url.searchParams) {
		const kept = KEPT[name.toLowerCase() as keyof typeof KEPT];

		if (kept) options[kept] = value;
	}

	const secure = URL.parse(`${parts.scheme!}://x${url.search}`);

	return {
		change: {
			engine,
			database: decoded(url.pathname.replace(/^\//u, '')),
			host: isMany ? hosts : url.hostname,
			options,
			port: isMany ? 0 : Number(url.port || 0),
			tls:
				(secure && tlsOf(secure)) ??
				(isHere(isMany ? hosts : url.hostname) ? 'off' : 'verify'),
			user: decoded(user),
		},
		password: decoded(secret.join(':')),
	};
};

/**
 * A line that tells where a connection goes.
 *
 * @param connection - the connection
 *
 * @returns its address, with no user nor password
 */
export const addressOf = (connection: DbConnection) => {
	const { database, engine, file, host, jdbcUrl, odbc, port } = connection;

	if (engine === 'sqlite') return file.split(/[/\\]/u).at(-1) ?? file;
	// a connection string may say more than a person wants on the screen
	if (engine === 'odbc') return odbc.includes('=') ? 'ODBC' : odbc;

	// what is after a question mark may say more, too
	if (engine === 'jdbc') return jdbcUrl.split(/[;?]/u)[0]!;

	const usual = usualPort(connection);
	const own = port && port !== usual ? `:${port}` : '';
	const place = `${host || 'localhost'}${own}`;

	return database ? `${place} / ${database}` : place;
};

/** A name inside the quotes of an engine, with the ones it has written twice. */
export const quoted = (name: string, [open, close]: Quotes) =>
	`${open}${name.replaceAll(close, close + close)}${close}`;

export const nameIn = (path: readonly DbStep[], ...kinds: DbStep['kind'][]) =>
	path.findLast(({ kind }) => kinds.includes(kind))?.name;

/**
 * The whole name of a table, as a statement of its engine takes it.
 *
 * @param engine - the engine
 * @param path - the way to the table
 *
 * @returns its name, in quotes
 */
export const tableName = (engine: DbEngine, path: readonly DbStep[]) => {
	const { quotes } = ENGINES[engine];
	const database = nameIn(path, 'database');

	return [
		// a namespace is where the session is, not a part of a name
		engine === 'iris' || database === 'main' ? undefined : database,
		nameIn(path, 'schema'),
		nameIn(path, 'table', 'view'),
	]
		.flatMap((name) => (name ? [quoted(name, quotes)] : []))
		.join('.');
};

/** The words for what goes wrong with a database, by its kind and by some codes. */
export interface DbErrorTexts {
	codes: Readonly<
		Partial<Record<DbError['kind'], Readonly<Record<string, string>>>>
	>;
	kinds: Readonly<Record<DbError['kind'], string>>;
}

/**
 * What went wrong, in the words of the person: what it is and what to do. What the
 * server or the core said stays apart, as its detail.
 *
 * @param error - the error
 * @param texts - the words of the app for them
 *
 * @returns its words
 */
export const dbErrorText = (error: DbError, texts: DbErrorTexts): string =>
	(error.code === undefined
		? undefined
		: texts.codes[error.kind]?.[error.code]) ?? texts.kinds[error.kind];

/**
 * What was said of an error, for under its words: nothing when the core only said what
 * those words already say.
 *
 * @param error - the error
 *
 * @returns what the server or the core said
 */
export const dbErrorDetail = (error: DbError): string | undefined =>
	error.kind === 'cancelled' || error.kind === 'busy'
		? undefined
		: error.message || undefined;

/**
 * An error in one line, for where there is room for no more.
 *
 * @param error - the error
 * @param texts - the words of the app for them
 *
 * @returns its words, with what was said of it
 */
export const dbErrorLine = (error: DbError, texts: DbErrorTexts): string => {
	const detail = dbErrorDetail(error);

	return detail
		? `${dbErrorText(error, texts)} (${detail})`
		: dbErrorText(error, texts);
};

/**
 * What the core rejected with. Anything else that failed is told as it is.
 *
 * @param error - what was thrown
 *
 * @returns the error of the database
 */
export const dbErrorOf = (error: unknown): DbError => {
	const known = error as Partial<DbError> | null;

	return typeof known === 'object' &&
		typeof known?.kind === 'string' &&
		typeof known.message === 'string'
		? (known as DbError)
		: {
				kind: 'server',
				message: error instanceof Error ? error.message : String(error),
			};
};
