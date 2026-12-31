import {
	type JdbcBridge,
	type JdbcConfig,
	type JdbcDriverInfo,
	type JdbcState,
	type JdbcStep,
} from './ipc.model.ts';

const KNOWN = [
	['postgres', 'PostgreSQL', 'org.postgresql:postgresql', ''],
	['sqlserver', 'SQL Server', 'com.microsoft.sqlserver:mssql-jdbc', ''],
	['mysql', 'MySQL / MariaDB', 'com.mysql:mysql-connector-j', ''],
	['iris', 'InterSystems IRIS', 'com.intersystems:intersystems-jdbc', ''],
	[
		'oracle',
		'Oracle',
		'com.oracle.database.jdbc:ojdbc8',
		'jdbc:oracle:thin:@//server:1521/service',
	],
	['h2', 'H2', 'com.h2database:h2', 'jdbc:h2:tcp://server:9092/database'],
] as const;

const VERSIONS = ['42.7.4', '42.7.3', '42.6.0'];

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The drivers of the preview: nothing is downloaded, and it is told as if it were.
 *
 * @returns their bridge, and what a connection looks at
 */
export const createDemoJdbc = () => {
	const here = new Map<string, string[]>();
	const trusted = new Set<string>();
	const passwords = new Set<string>();
	let hasJava = true;
	let isOwnJava = false;

	const infoOf = (
		config: JdbcConfig,
		[id, name, artifact, address]: readonly [
			string,
			string,
			string,
			string,
		],
	): JdbcDriverInfo => {
		const said = config.drivers[id];
		const versions = here.get(id) ?? [];
		const version = said?.version || versions[0] || '';
		const jar = said?.jar ?? '';

		return {
			address,
			artifact: said?.artifact || artifact,
			here: versions,
			id,
			isOwn: jar !== '',
			jar: jar || (version && `C:/data/jdbc/${id}-${version}.jar`),
			name,
			standing: jar
				? trusted.has(jar)
					? 'ready'
					: 'unknown'
				: versions.includes(version)
					? 'ready'
					: 'missing',
			version: jar ? '' : version,
		};
	};
	const state = (config: JdbcConfig): JdbcState => ({
		drivers: [
			...KNOWN.map((known) => infoOf(config, known)),
			...Object.entries(config.drivers)
				.filter(([id]) => KNOWN.every(([known]) => known !== id))
				.map(([id, { artifact, name }]) =>
					infoOf(config, [id, name, artifact, '']),
				),
		],
		java: hasJava
			? {
					isOwn: isOwnJava,
					path: 'C:/Program Files/Eclipse Adoptium/bin/java.exe',
					version: '21.0.2',
				}
			: null,
		withPassword: [...passwords],
	});
	const come = async (onStep: (step: JdbcStep) => void) => {
		const total = 1_100_000;

		for (const share of [0, 0.4, 0.8, 1]) {
			onStep({ done: total * share, total });
			await wait(40);
		}
	};
	const bridge: JdbcBridge = {
		download: async (config, id, version, onStep) => {
			await come(onStep);
			here.set(
				id,
				[...new Set([version, ...(here.get(id) ?? [])])].toSorted(
					(one, other) => other.localeCompare(one),
				),
			);

			return state(config);
		},
		java: async (config, onStep) => {
			await come(onStep);
			hasJava = true;
			isOwnJava = true;

			return state(config);
		},
		sourcePassword: ({ id }, password) => {
			if (password) passwords.add(id);
			else passwords.delete(id);

			return Promise.resolve();
		},
		state: (config) => Promise.resolve(state(config)),
		trust: (config, jar) => {
			trusted.add(jar);

			return Promise.resolve(state(config));
		},
		versions: async () => {
			await wait(40);

			return [...VERSIONS];
		},
	};

	return {
		bridge,
		/** What a connection by JDBC lacks, as the core says it. */
		lackOf: (id: string, from: string) => {
			if (from.endsWith('.jar'))
				return trusted.has(from) ? undefined : 'jdbcTrust';

			const versions = here.get(id) ?? [];

			return (from ? versions.includes(from) : versions.length > 0)
				? undefined
				: 'jdbcMissing';
		},
	};
};
