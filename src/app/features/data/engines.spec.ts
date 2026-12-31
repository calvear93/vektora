import { describe, expect, test } from 'vitest';
import { APP_TEXTS_EN as en } from '../../i18n/en.ts';
import { APP_TEXTS_ES as es } from '../../i18n/es.ts';
import {
	addressOf,
	dbErrorDetail,
	dbErrorLine,
	dbErrorOf,
	dbErrorText,
	newConnection,
	readAddress,
	readWebAddress,
	tableName,
	targetOf,
} from './engines.ts';
import { lookAt } from './look.model.ts';

describe('an address that is pasted', () => {
	test('fills the connection, with its password apart', () => {
		expect(
			readAddress(
				'postgresql://ana:p%40ss:w@db.test:6432/shop?sslmode=require',
			),
		).toStrictEqual({
			change: {
				database: 'shop',
				engine: 'postgres',
				host: 'db.test',
				options: {},
				port: 6432,
				tls: 'insecure',
				user: 'ana',
			},
			password: 'p@ss:w',
		});
	});

	test('on this machine it asks for no certificate; elsewhere it does', () => {
		expect(readAddress('mysql://root@localhost/a')?.change.tls).toBe('off');
		expect(readAddress('mysql://root@db.test/a')?.change.tls).toBe(
			'verify',
		);
		expect(readAddress('rediss://localhost/2')?.change).toMatchObject({
			database: '2',
			tls: 'verify',
		});
	});

	test('of several hosts, or found by its name', () => {
		expect(
			readAddress(
				'mongodb://a:1,b:2/shop?replicaSet=rs0&authSource=admin',
			)?.change,
		).toMatchObject({
			database: 'shop',
			host: 'a:1,b:2',
			options: { authSource: 'admin', replicaSet: 'rs0' },
			port: 0,
		});
		expect(
			readAddress('mongodb+srv://ana@cluster.test')?.change,
		).toMatchObject({
			host: 'cluster.test',
			options: { srv: 'true' },
			tls: 'verify',
		});
	});

	test('a file of SQLite, and what is none of these', () => {
		expect(
			readAddress(String.raw`sqlite:C:\data\shop.db`)?.change.file,
		).toBe(String.raw`C:\data\shop.db`);
		expect(readAddress('https://example.com')).toBeUndefined();
		expect(readAddress('db.test')).toBeUndefined();
	});
});

describe('what shows a table', () => {
	const path = [
		{ kind: 'schema', name: 'public' },
		{ kind: 'table', name: 'a"b' },
	] as const;

	test('is in the words of its engine, with its name in quotes', () => {
		expect(lookAt('postgres', path)).toBe(
			'SELECT * FROM "public"."a""b" LIMIT 200;',
		);
		expect(lookAt('sqlserver', path)).toBe(
			'SELECT TOP 200 * FROM [public].[a"b];',
		);
		expect(
			tableName('mysql', [
				{ kind: 'database', name: 'shop' },
				{ kind: 'table', name: 'a`b' },
			]),
		).toBe('`shop`.`a``b`');
	});

	test('the namespace of IRIS is not part of a name', () => {
		expect(
			lookAt('iris', [{ kind: 'database', name: 'USER' }, ...path]),
		).toBe('SELECT TOP 200 * FROM "public"."a""b";');
	});

	test('a collection, and a key by what it holds', () => {
		expect(lookAt('mongodb', [{ kind: 'collection', name: 'it"s' }])).toBe(
			String.raw`db.getCollection("it\"s").find({}).limit(200)`,
		);
		expect(lookAt('redis', [{ kind: 'key', name: 'user:1' }], 'hash')).toBe(
			'HGETALL "user:1"',
		);
		expect(lookAt('postgres', [path[0]])).toBeUndefined();
	});
});

test('where a connection goes is told with no user', () => {
	const connection = {
		...newConnection('postgres'),
		database: 'shop',
		host: 'db.test',
		user: 'ana',
	};

	expect(addressOf(connection)).toBe('db.test / shop');
	expect(addressOf({ ...connection, port: 6432 })).toBe(
		'db.test:6432 / shop',
	);
	expect(
		addressOf({
			...connection,
			engine: 'odbc',
			odbc: 'Driver={X};Server=y',
		}),
	).toBe('ODBC');
});

test('an error of the core is told from any other', () => {
	expect(dbErrorOf({ kind: 'refused', message: 'no' }).kind).toBe('refused');
	expect(dbErrorOf(new Error('off'))).toStrictEqual({
		kind: 'server',
		message: 'off',
	});
});

describe('the address of the web of IRIS', () => {
	test('says its server, its port, its encryption and where its web server has it', () => {
		expect(
			readWebAddress(
				'https://iris.test/dev/csp/sys/UtilHome.csp?$NAMESPACE=APP',
			),
		).toStrictEqual({
			database: 'APP',
			host: 'iris.test',
			port: 443,
			tls: 'verify',
			urlPrefix: '/dev',
		});
		expect(
			readWebAddress(' http://localhost:52773/csp/sys/UtilHome.csp '),
		).toStrictEqual({
			host: 'localhost',
			port: 52_773,
			tls: 'off',
			urlPrefix: '',
		});
		// the one of its API says the namespace in its path
		expect(
			readWebAddress(
				'https://iris.test:8443/api/atelier/v1/%25SYS/action',
			),
		).toMatchObject({ database: '%SYS', port: 8443, urlPrefix: '' });
		expect(readWebAddress('http://iris.test/iris/')).toMatchObject({
			port: 80,
			urlPrefix: '/iris',
		});
	});

	test('is nothing for what is not one', () => {
		expect(readWebAddress('iris.test')).toBeUndefined();
		expect(readWebAddress('iris://iris.test:1972/USER')).toBeUndefined();
		expect(readWebAddress('https://')).toBeUndefined();
	});
});

describe('what goes wrong', () => {
	const { errors } = en.data;

	test('is told by its code, or by its kind', () => {
		expect(
			dbErrorText(
				{ code: '28P01', kind: 'connect', message: 'x' },
				errors,
			),
		).toBe(errors.codes.connect['28P01']);
		// a number is only what it is for its kind: 401 is of the web, when connecting
		expect(
			dbErrorText({ code: '401', kind: 'server', message: 'x' }, errors),
		).toBe(errors.kinds.server);
		expect(dbErrorText({ kind: 'lost', message: 'x' }, errors)).toBe(
			errors.kinds.lost,
		);
	});

	test('keeps what the server said as its detail', () => {
		const error = {
			code: '-30',
			kind: 'server',
			message: "Table 'A.B' not found",
		} as const;

		expect(dbErrorDetail(error)).toBe("Table 'A.B' not found");
		expect(dbErrorLine(error, errors)).toBe(
			`${errors.codes.server['-30']} (Table 'A.B' not found)`,
		);
		// the core only says again what the words say
		expect(
			dbErrorLine(
				{ kind: 'cancelled', message: 'it was stopped' },
				errors,
			),
		).toBe(errors.kinds.cancelled);
	});

	test('has the same words in both languages', () => {
		for (const kind of ['connect', 'refused', 'server'] as const)
			expect(
				Object.keys(es.data.errors.codes[kind]).toSorted(),
			).toStrictEqual(Object.keys(errors.codes[kind]).toSorted());
	});
});

test('a password that is kept is for where the connection went', () => {
	const kept = { ...newConnection('postgres'), host: 'db.test', user: 'ana' };
	const same = (change: Partial<typeof kept>) =>
		targetOf({ ...kept, ...change }) === targetOf(kept);

	// what says nothing of where it goes, and the usual port written out
	expect(same({ name: 'Shop', production: true, readOnly: false })).toBe(
		true,
	);
	expect(same({ database: 'shop' })).toBe(true);
	expect(same({ port: 5432 })).toBe(true);

	expect(same({ host: 'other.test' })).toBe(false);
	expect(same({ user: 'eve' })).toBe(false);
	expect(same({ tls: 'off' })).toBe(false);
	expect(same({ options: { schema: 'x' } })).toBe(false);
});
