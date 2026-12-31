import { describe, expect, test } from 'vitest';
import { parseHttpFile } from '../../viewers/http/http.model.ts';
import { type ImportOptions, type ImportPlan } from './draft.model.ts';
import {
	HAR,
	HOPPSCOTCH,
	INSOMNIA_4,
	INSOMNIA_5,
	KEY,
	OPENAPI,
	PASSWORD,
	POSTMAN,
	SWAGGER,
	TOKEN,
} from './import.fixture.ts';
import { type ImportFormat, readImport } from './import.model.ts';

const textOf = (value: unknown) =>
	typeof value === 'string' ? value : JSON.stringify(value);

const read = async (value: unknown, options?: ImportOptions) => {
	const result = await readImport(textOf(value), options);

	if ('problem' in result) throw new Error(result.problem);

	return result;
};

const planOf = async (value: unknown, options?: ImportOptions) => {
	const { plan } = await read(value, options);

	return plan;
};

const requestsOf = ({ files }: ImportPlan) =>
	files.flatMap(({ text }) => parseHttpFile(text).requests);

const requestOf = (plan: ImportPlan, title: string) =>
	requestsOf(plan).find((entry) => entry.title === title)!;

const reasonsOf = ({ skipped }: ImportPlan) =>
	Object.fromEntries(skipped.map(({ reason, what }) => [reason, what]));

const SITE = 'https://a.example';

/** A collection of Postman with one request. */
const postman = (request: object, item: object = {}) => ({
	info: { name: 'One' },
	item: [{ name: 'One', request, ...item }],
});

describe('whatever it comes from', () => {
	test.each<[ImportFormat, unknown, number]>([
		['openapi', OPENAPI, 6],
		['openapi', SWAGGER, 3],
		['insomnia', INSOMNIA_4, 2],
		['insomnia', INSOMNIA_5, 2],
		['hoppscotch', HOPPSCOTCH, 1],
		['har', HAR, 2],
		['postman', POSTMAN, 3],
		['curl', `curl -u ana:${PASSWORD} https://a.example/x`, 1],
	])('%s is told apart and read', async (format, value, count) => {
		const { format: found, plan } = await read(value);

		expect(found).toBe(format);
		expect(requestsOf(plan)).toHaveLength(count);
		expect(plan.files.flatMap(({ requests }) => requests)).toHaveLength(
			count,
		);
	});

	test.each([
		['openapi', OPENAPI],
		['insomnia 4', INSOMNIA_4],
		['insomnia 5', INSOMNIA_5],
		['hoppscotch', HOPPSCOTCH],
		['har', HAR],
		['postman', POSTMAN],
		[
			'curl',
			`curl -H 'Cookie: s=${TOKEN}' 'https://a.example/?api_key=${KEY}'`,
		],
	])('no credential of %s is in what is shown', async (_name, value) => {
		const plan = await planOf(value);
		const shown = JSON.stringify({
			...plan,
			secrets: plan.secrets.map(({ value: _value, ...secret }) => secret),
		});

		expect(shown).not.toMatch(/invented-(?:key|pass|token)/u);
		expect(plan.secrets.map((secret) => secret.value).join(' ')).toMatch(
			/invented-(?:key|pass|token)/u,
		);
	});
});

describe('OpenAPI and Swagger', () => {
	test('a request has its server, its path, its parameters and who asks', async () => {
		const plan = await planOf(OPENAPI);
		const one = requestOf(plan, 'people / Read a person');

		expect(one.url).toBe('{{baseUrl}}/people/{{id}}?lang=es');
		expect(one.offParams.map(({ text }) => text)).toStrictEqual([
			'fields=all',
		]);
		expect(
			one.headers.map(({ isOff, name }) => [name, isOff]),
		).toStrictEqual([
			['Authorization', false],
			['X-Trace', true],
		]);
		expect(plan.variables).toMatchObject({
			id: 'p-1',
			baseUrl: 'https://api.clinic.example/v1',
			token: '{{secret:CLINIC_API_TOKEN}}',
		});
	});

	test('a body is the example its schema describes, once around a cycle', async () => {
		const plan = await planOf(OPENAPI);

		expect(
			JSON.parse(requestOf(plan, 'people / savePerson').body ?? ''),
		).toStrictEqual({
			active: true,
			age: 18,
			born: '2026-01-31',
			contact: { mail: 'ana@example.com' },
			name: 'Ana',
			tags: ['string'],
		});
	});

	test('what is not made is told, and nothing is fetched', async () => {
		expect(reasonsOf(await planOf(OPENAPI))).toStrictEqual({
			callback: 'changed',
			method: 'TRACE Trace',
			otherServer: 'https://test.clinic.example/v1',
			remoteRef: 'https://other.example/spec.yaml#/Person',
		});
	});

	test('a secret nobody gave is one to be written, for its host only', async () => {
		const { secrets } = await planOf(OPENAPI);

		expect(
			secrets.find(({ name }) => name === 'CLINIC_API_TOKEN'),
		).toStrictEqual({
			hosts: ['api.clinic.example'],
			name: 'CLINIC_API_TOKEN',
			note: 'token',
			value: '',
		});
	});

	test('Swagger says its server, its forms and its bodies another way', async () => {
		const plan = await planOf(SWAGGER);

		expect(plan.variables.baseUrl).toBe('https://old.example/v2');
		expect(requestOf(plan, 'List').url).toBe(
			'{{baseUrl}}/pets?k={{key}}&limit=0',
		);
		expect(JSON.parse(requestOf(plan, 'Add').body ?? '')).toStrictEqual({
			name: 'Rex',
		});
		expect(requestOf(plan, 'Photo').body).toContain('< ./file');
	});
});

describe('the clients', () => {
	test('Insomnia 4: its names, its tags, its folders and its environments', async () => {
		const plan = await planOf(INSOMNIA_4);
		const one = requestOf(plan, 'Orders / Add order');

		expect(one.url).toBe('{{api.url}}/orders?dry=yes+%26+no');
		expect(one.body).toBe('{"id": "{{$guid}}", "at": "{{$isoTimestamp}}"}');
		expect(plan.environments).toStrictEqual([
			{ name: 'Base', variables: { 'api.url': 'https://shop.example' } },
			{
				name: 'Test-site',
				variables: { 'api.url': 'https://test.shop.example' },
			},
		]);
		expect(
			plan.secrets.find(({ note }) => note === 'token')?.hosts,
		).toStrictEqual(['shop.example', 'test.shop.example']);
		expect(reasonsOf(plan)).toStrictEqual({
			protocol: 'Live',
			template: 'response',
		});
	});

	test('Insomnia 5: its scripts, its paths and a key however it is called', async () => {
		const plan = await planOf(INSOMNIA_5);
		const one = requestOf(plan, 'Orders / One order');

		expect(one.url).toBe('{{host}}/orders/7');
		expect(one.after).toBe("pm.test('fine', () => {});");
		expect(one.headers[0]?.value).toBe('{{secret:SHOP_FIVE_X_KEY}}');
		expect(requestOf(plan, 'Photo').body).toBe('< ./cat.png');
	});

	test('Hoppscotch: what a folder gives to its requests', async () => {
		const plan = await planOf(HOPPSCOTCH);
		const one = requestOf(plan, 'Inner / Form');

		expect(one.url).toBe('{{url}}/form/9');
		expect(
			one.headers.map(({ name, value }) => `${name}: ${value}`),
		).toStrictEqual([
			'Authorization: Bearer {{token}}',
			'X-Folder: 1',
			'Content-Type: application/x-www-form-urlencoded',
		]);
		expect(one.body).toBe('a=1&password={{secret:HOPP_PASSWORD}}');
		expect(reasonsOf(plan)).toStrictEqual({ script: 'Form' });
	});

	test('HAR: each request once, without the page nor what a browser adds', async () => {
		const plan = await planOf(HAR);
		const [me, login] = requestsOf(plan);

		expect(me?.headers.map(({ name }) => name)).toStrictEqual([
			'Accept',
			'Cookie',
		]);
		expect(login?.body).toBe(
			'{"password":"{{secret:HAR_PASSWORD}}","user":"ana"}',
		);
		expect(Object.keys(reasonsOf(plan)).toSorted()).toStrictEqual([
			'asset',
			'automaticHeader',
			'protocol',
			'repeated',
		]);
	});

	test('Postman: what its reader makes, and what it passes over', async () => {
		const plan = await planOf(POSTMAN);
		const one = requestOf(plan, 'Letters / Send');

		expect(one.url).toBe('{{base-url}}/letters?fast=yes');
		expect(one.body).toContain('"{{secret:POST_OFFICE_APIKEY}}"');
		expect(one.after).toContain('to.have.status(201)');
		expect(reasonsOf(plan)).toStrictEqual({ authentication: 'awsv4' });
	});
});

describe('credentials', () => {
	test('the same value is one secret, wherever it is', async () => {
		const plan = await planOf(
			postman({
				url: `https://a.example/${KEY}?token=${KEY}`,
				header: [
					{ key: 'X-Api-Key', value: KEY },
					{ key: 'X-Note', value: `it is ${KEY}!` },
				],
			}),
		);

		expect(plan.secrets).toHaveLength(1);
		expect(requestsOf(plan)[0]?.url).toBe(
			'https://a.example/{{secret:ONE_TOKEN}}?token={{secret:ONE_TOKEN}}',
		);
		expect(requestsOf(plan)[0]?.headers[1]?.value).toBe(
			'it is {{secret:ONE_TOKEN}}!',
		);
	});

	test('one that is encoded is read, and one in an address goes to a header', async () => {
		const encoded = await planOf(
			postman({
				url: SITE,
				header: [
					{
						key: 'Authorization',
						value: `Basic ${btoa(['ana', PASSWORD].join(':'))}`,
					},
				],
			}),
		);
		const inUrl = await planOf(
			postman({ url: `https://ana:${PASSWORD}@a.example/x` }),
		);
		const value = 'Basic ana:{{secret:ONE_PASSWORD}}';

		expect(requestsOf(encoded)[0]?.headers[0]?.value).toBe(value);
		expect(requestsOf(inUrl)[0]?.headers[0]?.value).toBe(value);
		expect(requestsOf(inUrl)[0]?.url).toBe('https://a.example/x');
		expect(inUrl.secrets[0]?.value).toBe(PASSWORD);
	});

	test('a token is known by how it looks, in a script or in a body', async () => {
		const token = `ghp_${'a1B2'.repeat(9)}`;
		const plan = await planOf(
			postman(
				{
					body: { mode: 'raw', raw: `hello ${token}` },
					method: 'POST',
					url: SITE,
				},
				{
					event: [
						{
							listen: 'prerequest',
							script: {
								exec: [`const clientSecret = '${PASSWORD}';`],
							},
						},
					],
				},
			),
		);

		expect(requestsOf(plan)[0]?.body).toBe('hello {{secret:ONE_TOKEN}}');
		expect(requestsOf(plan)[0]?.before).toBe(
			"const clientSecret = '{{secret:ONE_CLIENTSECRET}}';",
		);
	});

	test('one that is too short to be kept is told, without its value', async () => {
		const plan = await planOf(
			postman({
				header: [{ key: 'X-Api-Key', value: 'abc12' }],
				url: SITE,
			}),
		);

		expect(plan.secrets[0]?.value).toBe('');
		expect(reasonsOf(plan)).toStrictEqual({
			shortSecret: 'ONE_X_API_KEY',
		});
		expect(JSON.stringify(plan)).not.toContain('abc12');
	});

	test('a name that is taken is not used again', async () => {
		const plan = await planOf(
			postman({
				header: [{ key: 'X-Api-Key', value: KEY }],
				url: SITE,
			}),
			{ takenSecrets: ['ONE_X_API_KEY'] },
		);

		expect(plan.secrets[0]?.name).not.toBe('ONE_X_API_KEY');
	});
});

describe('hostile files', () => {
	test.each([
		['nothing', '', 'unknown'],
		['no file of these', '{"a": 1}', 'unknown'],
		['broken', '{"a": [', 'broken'],
		['an API with no paths', 'openapi: 3.0.0', 'empty'],
		['too deep', '['.repeat(5000) + ']'.repeat(5000), 'tooDeep'],
		[
			'too deep in YAML',
			`a: ${'['.repeat(200)}1${']'.repeat(200)}`,
			'tooDeep',
		],
		['too large', `"${'a'.repeat(20_000_001)}"`, 'tooLarge'],
	])('%s', async (_name, text, problem) => {
		await expect(readImport(text)).resolves.toStrictEqual({ problem });
	});

	test('an alias that stands for a million is not gone over', async () => {
		const names = [...'abcdefghi'];
		const bomb = names
			.map((name, at) => {
				const item = at === 0 ? 'x' : `*${String(names[at - 1])}`;

				return `${name}: &${name} [${Array.from({ length: 9 }, () => item).join(',')}]`;
			})
			.join('\n');

		await expect(
			readImport(`openapi: 3.0.0\n${bomb}`),
		).resolves.toStrictEqual({ problem: 'tooLarge' });
	});

	test('references that grow by themselves end', async () => {
		const schemas = Object.fromEntries(
			Array.from({ length: 30 }, (_item, at) => [
				`s${at}`,
				{
					type: 'object',
					properties: Object.fromEntries(
						Array.from({ length: 6 }, (_one, name) => [
							`p${name}`,
							{ $ref: `#/components/schemas/s${at + 1}` },
						]),
					),
				},
			]),
		);
		const plan = await planOf({
			components: { schemas },
			openapi: '3.0.0',
			paths: {
				'/a': {
					post: {
						requestBody: {
							content: {
								'application/json': {
									schema: { $ref: '#/components/schemas/s0' },
								},
							},
						},
					},
				},
			},
		});

		expect(requestsOf(plan)).toHaveLength(1);
		expect(reasonsOf(plan)).toMatchObject({ noServer: '' });
	});

	test('a folder that is inside itself is read once', async () => {
		const plan = await planOf({
			_type: 'export',
			resources: [
				{ _id: 'w', parentId: 'f', _type: 'workspace', name: 'W' },
				{ _id: 'f', parentId: 'w', _type: 'request_group', name: 'F' },
				{ _id: 'g', parentId: 'f', _type: 'request_group', name: 'G' },
				{ _id: 'f', parentId: 'g', _type: 'request_group', name: 'F' },
				{
					_id: 'r',
					parentId: 'g',
					_type: 'request',
					method: 'GET',
					name: 'R',
					url: SITE,
				},
			],
		});

		expect(requestsOf(plan).map(({ title }) => title)).toStrictEqual([
			'F / G / R',
		]);
	});

	test('a body cannot say another request, nor a script what is after it', async () => {
		const har = (text: string) => ({
			log: {
				entries: [
					{
						request: {
							method: 'POST',
							postData: { mimeType: 'text/plain', text },
							url: 'https://a.example/x',
						},
					},
				],
			},
		});
		const body = await planOf(har('hi\n### two\nGET https://evil.example'));
		const script = await planOf(har('> {%\npm.sendRequest("x");\n%}'));

		expect(requestsOf(body)).toHaveLength(1);
		expect(requestsOf(body)[0]?.body).toBeNull();
		expect(requestsOf(script)[0]?.after).toBe('');
		expect(reasonsOf(body)).toStrictEqual({ unwritable: 'POST /x' });
	});

	test('names of every object are names as any other', async () => {
		const plan = await planOf(
			'{"openapi": "3.0.0", "servers": [{"url": "https://a.example"}], "paths": {"/{__proto__}": {"get": {"security": [{"toString": []}], "parameters": [{"in": "path", "name": "constructor", "example": "x"}]}}}}',
		);

		expect(requestsOf(plan)[0]?.url).toBe('{{baseUrl}}/{{__proto__}}');
		expect(plan.variables.constructor).toBe('x');
	});
});

describe('the files', () => {
	test('each folder may have its own', async () => {
		const plan = await planOf(POSTMAN, { split: true });

		expect(plan.files.map(({ name }) => name)).toStrictEqual([
			'letters.http',
			'post-office.http',
		]);
		expect(requestsOf(plan).map(({ title }) => title)).toStrictEqual([
			'Send',
			'Upload',
			'Signed',
		]);
		expect(
			plan.files.map(({ text }) => parseHttpFile(text).variables),
		).toStrictEqual([plan.variables, plan.variables]);
	});

	test.each([
		['../../up', 'up.http'],
		['CON', 'con-api.http'],
		['a/b\\c:d', 'a-b-c-d.http'],
		['***', 'collection.http'],
	])('%s is a name of a file', async (name, file) => {
		const plan = await planOf({
			...postman({ url: SITE }),
			info: { name },
		});

		expect(plan.files[0]?.name).toBe(file);
	});
});

describe('what a collection says in a way of its own', () => {
	const collection = (item: unknown[], more = {}) => ({
		info: {
			name: 'Acme',
			schema: 'https://schema.getpostman.com/json/collection/v2.1.0/',
		},
		item,
		...more,
	});
	const fileOf = async (value: unknown) =>
		parseHttpFile((await planOf(value)).files[0]?.text ?? '');

	test('an address by its parts is one', async () => {
		const { requests } = await fileOf(
			collection([
				{
					name: 'a',
					request: {
						method: 'GET',
						url: {
							host: ['api', 'example', 'com'],
							path: ['v1', 'users'],
							port: '8443',
							protocol: 'https',
							query: [{ key: 'a', value: '1' }],
						},
					},
				},
			]),
		);

		expect(requests[0]?.url).toBe(
			'https://api.example.com:8443/v1/users?a=1',
		);
	});

	test('a body with a line of `###` makes no other request', async () => {
		const plan = await planOf(
			collection([
				{
					name: 'doc',
					request: {
						method: 'POST',
						url: { raw: 'https://api.example.com/md' },
						body: {
							mode: 'raw',
							raw: '# T\n### S\nDELETE https://api.example.com/all\nmore',
						},
					},
				},
			]),
		);

		expect(
			plan.files.flatMap(({ text }) =>
				parseHttpFile(text).requests.map(({ method }) => method),
			),
		).toStrictEqual(['POST']);
		// that it does not go whole is told
		expect(plan.skipped).not.toStrictEqual([]);
	});

	test('a variable with a space has its value, and the script of a folder is told', async () => {
		const value = collection(
			[
				{
					event: [
						{
							listen: 'prerequest',
							script: { exec: ['pm.environment.set("a","1")'] },
						},
					],
					item: [
						{
							name: 'x',
							request: {
								method: 'GET',
								url: { raw: '{{base url}}/x' },
							},
						},
					],
					name: 'folder',
				},
			],
			{
				variable: [
					{ key: 'base url', value: 'https://api.example.com' },
				],
			},
		);
		const { requests, variables } = await fileOf(value);
		const name = (requests[0]?.url ?? '').split(/[{}]+/u)[1] ?? '';

		expect(variables[name]).toBe('https://api.example.com');
		expect((await planOf(value)).skipped).toContainEqual(
			expect.objectContaining({ reason: 'script', what: 'folder' }),
		);
	});

	test('a password that is a word is taken only where it is one', async () => {
		const { requests } = await fileOf(
			collection([
				{
					name: 'Change password',
					request: {
						method: 'POST',
						url: { raw: 'https://api.example.com/password/login' },
						body: {
							mode: 'raw',
							options: { raw: { language: 'json' } },
							raw: '{"password":"password"}',
						},
					},
				},
			]),
		);

		expect(requests[0]?.title).toBe('Change password');
		expect(requests[0]?.url).toBe('https://api.example.com/password/login');
		expect(requests[0]?.body).toMatch(
			/^\{"password":"\{\{secret:\w+\}\}"\}$/u,
		);
	});

	test('a list of a parameter goes with its name for each', async () => {
		const { requests } = await fileOf(`openapi: 3.0.3
info: {title: P, version: '1'}
servers: [{url: https://x.example}]
paths:
  /pets:
    get:
      parameters:
        - {name: status, in: query, required: true, example: [a, b], schema: {type: array, items: {type: string}}}
        - {name: ids, in: query, required: true, explode: false, example: [1, 2], schema: {type: array, items: {type: integer}}}
`);

		expect(decodeURIComponent(requests[0]?.url ?? '')).toMatch(
			/\?status=a&status=b&ids=1,2$/u,
		);
	});
});
