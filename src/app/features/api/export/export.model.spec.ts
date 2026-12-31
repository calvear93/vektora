import { describe, expect, test } from 'vitest';
import { parse } from 'yaml';
import {
	type HttpEntry,
	parseHttpFile,
} from '../../viewers/http/http.model.ts';
import { OPENAPI, POSTMAN } from '../import/import.fixture.ts';
import { readImport } from '../import/import.model.ts';
import { toHttpFile } from './merge.model.ts';
import { toOpenApi } from './openapi-export.model.ts';
import { toPostman } from './postman-export.model.ts';

const FILE = `@host = https://api.example
@id = 7
@key = {{secret:API_KEY}}

### Log in
# @name login
POST {{host}}/login
Content-Type: application/x-www-form-urlencoded

user=ana&password={{secret:PASS}}

### people / Read
# @depends login
# @timeout 5000
GET {{host}}/people/{{id}}?lang=es
Authorization: Bearer {{login.response.body.$.token}}
X-Key: {{key}}
# X-Off: 1
# ?page=2

### people / Write
# @follow
PUT {{host}}/people/{{id}}
Authorization: Basic ana:{{secret:PASS}}
Content-Type: application/json

{
  "id": {{id}},
  "note": "{{$guid}}"
}

> {%
pm.test('fine', () => {});
%}

### people / Photo
POST {{host}}/people/{{id}}/photo
Content-Type: multipart/form-data; boundary=vektora-form

--vektora-form
Content-Disposition: form-data; name="note"

hi
--vektora-form
Content-Disposition: form-data; name="photo"; filename="cat.png"

< ./cat.png
--vektora-form--

### Live
WEBSOCKET wss://api.example/live
`;

const READ = 'people / Read';

const source = { name: 'people.http', text: FILE };

const imported = async (text: string) => {
	const result = await readImport(text);

	if ('problem' in result) throw new Error(result.problem);

	return result.plan;
};

/** What a request asks, without what no other program is told. */
const asked = (entry: HttpEntry) => ({
	after: entry.after,
	before: entry.before,
	body: entry.body,
	method: entry.method,
	offParams: entry.offParams.map(({ text }) => text),
	title: entry.title,
	url: entry.url,
	headers: entry.headers
		.map(
			({ isOff, name, value }) => `${isOff ? '# ' : ''}${name}: ${value}`,
		)
		.toSorted(),
});

const allAsked = (text: string) => parseHttpFile(text).requests.map(asked);

describe('to a .http file', () => {
	test('a whole file is as it was', () => {
		expect(toHttpFile([source]).text).toBe(FILE);
		expect(toHttpFile([source]).secrets).toStrictEqual(['API_KEY', 'PASS']);
	});

	test('one request brings the ones it needs, as they were', () => {
		const { lost, text } = toHttpFile([{ ...source, indexes: [1] }]);
		const { requests, variables } = parseHttpFile(text);

		expect(requests.map(({ title }) => title)).toStrictEqual([
			'Log in',
			READ,
		]);
		expect(allAsked(text)).toStrictEqual(allAsked(FILE).slice(0, 2));
		expect(requests[1]?.timeoutMs).toBe(5000);
		expect(variables).toStrictEqual(parseHttpFile(FILE).variables);
		expect(lost).toStrictEqual([]);
	});

	test('a name that two files have is another in the second', () => {
		const other = `@host = https://other.example
@id = 7
@base = {{host}}/v1

# @name login
GET {{base}}/{{host}}

### After
# @depends login
GET {{base}}/{{login.response.body.$.id}}
`;
		const { lost, text } = toHttpFile([
			source,
			{ name: 'other.http', text: other },
		]);
		const { requests, variables } = parseHttpFile(text);

		expect(variables).toMatchObject({
			id: '7',
			base: '{{host-2}}/v1',
			host: 'https://api.example',
			'host-2': 'https://other.example',
		});
		expect(requests.at(-2)).toMatchObject({
			id: 'login-2',
			url: '{{base}}/{{host-2}}',
		});
		expect(requests.at(-1)).toMatchObject({
			depends: ['login-2'],
			url: '{{base}}/{{login-2.response.body.$.id}}',
		});
		expect(lost).toStrictEqual([
			{ reason: 'renamed', what: 'other.http: host → host-2' },
		]);
	});
});

describe('to Postman', () => {
	test('the folders, the ways to ask and the scripts are the ones of it', () => {
		const made = JSON.parse(toPostman('People', [source]).text) as {
			item: Array<{ name: string; item?: unknown[] }>;
			variable: unknown[];
		};

		expect(made.item.map(({ name }) => name)).toStrictEqual([
			'Log in',
			'people',
		]);
		expect(made.item[1]?.item).toHaveLength(3);
		expect(made.item[1]?.item?.[1]).toMatchObject({
			event: [{ listen: 'test' }],
			protocolProfileBehavior: { followRedirects: true },
			request: {
				auth: { type: 'basic' },
				url: { host: ['{{host}}'], path: ['people', '{{id}}'] },
			},
		});
		expect(made.variable).toContainEqual({
			key: 'PASS',
			type: 'secret',
			value: '',
		});
	});

	test('what it does not know is told', () => {
		expect(toPostman('People', [source]).lost).toStrictEqual([
			{ reason: 'depends', what: READ },
			{ reason: 'answer', what: READ },
			{ reason: 'timeout', what: READ },
			{ reason: 'protocol', what: 'Live' },
		]);
	});

	test('what comes back is what went', async () => {
		const plan = await imported(toPostman('People', [source]).text);
		const text = plan.files[0]?.text ?? '';
		const again = await imported(
			toPostman('People', [{ name: 'a', text }]).text,
		);

		expect(allAsked(text).map(({ url }) => url)).toStrictEqual(
			allAsked(FILE)
				.slice(0, 4)
				.map(({ url }) => url),
		);
		expect(allAsked(text)[3]).toStrictEqual(allAsked(FILE)[3]);
		expect(allAsked(again.files[0]?.text ?? '')).toStrictEqual(
			allAsked(text),
		);
	});

	test('a collection of it that is imported comes out the same', async () => {
		const first = await imported(JSON.stringify(POSTMAN));
		const text = first.files[0]?.text ?? '';
		const second = await imported(
			toPostman(first.name, [{ name: 'a', text }]).text,
		);

		expect(
			allAsked(second.files[0]?.text ?? '').map(
				({ body: _body, headers: _headers, ...rest }) => rest,
			),
		).toStrictEqual(
			allAsked(text).map(
				({ body: _body, headers: _headers, ...rest }) => rest,
			),
		);
		expect(second.secrets).toHaveLength(first.secrets.length);
		expect(second.secrets.every(({ value }) => value === '')).toBe(true);
	});
});

describe('to OpenAPI', () => {
	test('it says the paths, what each takes and how to ask', async () => {
		const { lost, text } = await toOpenApi('People', [source]);
		const made = JSON.parse(text) as Record<string, unknown>;

		expect(made).toMatchObject({
			openapi: '3.0.3',
			servers: [{ url: 'https://api.example' }],
			paths: {
				'/people/{id}': {
					get: {
						security: [{ bearerAuth: [], 'X-Key': [] }],
						summary: 'Read',
						tags: ['people'],
						parameters: [
							{ example: '7', in: 'path', name: 'id' },
							{ example: 'es', name: 'lang', required: true },
							{ example: '2', in: 'query', name: 'page' },
							{ example: '1', in: 'header', name: 'X-Off' },
						],
					},
				},
			},
		});
		expect(lost).toContainEqual({ reason: 'script', what: 'Write' });
		expect(text).not.toContain('secret:');
	});

	test('what comes back asks the same', async () => {
		const { text } = await toOpenApi('People', [source]);
		const plan = await imported(text);
		const made = parseHttpFile(plan.files[0]?.text ?? '').requests;

		expect(
			made
				.map(({ method, title, url }) => [method, title, url])
				.toSorted(),
		).toStrictEqual(
			[
				['GET', READ, '{{baseUrl}}/people/{{id}}?lang=es'],
				['POST', 'Log in', '{{baseUrl}}/login'],
				['POST', 'people / Photo', '{{baseUrl}}/people/{{id}}/photo'],
				['PUT', 'people / Write', '{{baseUrl}}/people/{{id}}'],
			].toSorted(),
		);
		expect(made.find(({ title }) => title === 'people / Write')?.body).toBe(
			'{\n  "id": 7,\n  "note": "{{$guid}}"\n}',
		);
	});

	test('an API that is imported comes out with its paths, in YAML too', async () => {
		const plan = await imported(OPENAPI);
		const sources = [{ name: 'a', text: plan.files[0]?.text ?? '' }];
		const { text } = await toOpenApi(plan.name, sources, { yaml: true });
		const made = parse(text) as { paths: object; servers: unknown };
		const again = await imported(text);

		expect(Object.keys(made.paths)).toStrictEqual([
			'/people/{id}',
			'/people',
			'/login',
			'/away',
		]);
		expect(made.servers).toStrictEqual([
			{ url: 'https://api.clinic.example/v1' },
		]);
		expect(
			again.files[0]?.requests.map(({ title }) => title),
		).toStrictEqual(plan.files[0]?.requests.map(({ title }) => title));
	});

	test('two that ask for the same path are one, and another server is said', async () => {
		const { lost, text } = await toOpenApi('x', [
			{
				name: 'x',
				text: `### A
GET https://a.example/x/{{one}}
### B
GET https://a.example/x/{{two}}
### C
DELETE https://b.example/x/{{two}}
### D
GET {{nowhere}}/y
`,
			},
		]);

		expect(lost).toStrictEqual([
			{ reason: 'repeated', what: 'B' },
			{ reason: 'server', what: 'D' },
		]);
		expect(JSON.parse(text)).toMatchObject({
			paths: {
				'/y': { get: {} },
				'/x/{one}': {
					delete: { servers: [{ url: 'https://b.example' }] },
				},
			},
		});
	});

	test('a credential a person wrote by hand is not an example', async () => {
		const { text } = await toOpenApi('x', [
			{
				name: 'x',
				text: `### A
POST https://a.example/x?token=by-hand-1
X-Api-Key: by-hand-2
Authorization: Bearer by-hand-3
Cookie: sid=by-hand-4
Content-Type: application/x-www-form-urlencoded

password=by-hand-5
`,
			},
		]);

		expect(text).not.toContain('by-hand');
		expect(text).toContain('"password"');
	});
});

describe('what is exported is of its own file, and says no credential', () => {
	const first = `@host = dev.example.com
@baseUrl = https://{{host}}/api
### a
GET {{baseUrl}}/a
`;

	test('a variable made with another that changed its name changes as well', () => {
		const { text } = toHttpFile([
			{ name: 'one', text: first },
			{
				name: 'two',
				text: first.replace('dev.', 'prod.').replace('/a\n', '/b\n'),
			},
		]);
		const { requests, variables } = parseHttpFile(text);
		const fill = (url = ''): string =>
			url.includes('{{')
				? fill(
						url.replaceAll(
							/\{\{(?<name>[^{}]+)\}\}/gu,
							(_, name: string) => variables[name] ?? '',
						),
					)
				: url;

		expect(requests.map(({ url }) => fill(url))).toStrictEqual([
			'https://dev.example.com/api/a',
			'https://prod.example.com/api/b',
		]);
	});

	test('one request goes with the variables it names, and no other', () => {
		const { text } = toHttpFile([
			{
				indexes: [0],
				name: 'one',
				text: `@prodPassword = by-hand\n${first}\n### b\nGET {{baseUrl}}/b\n`,
			},
		]);

		expect(text).not.toContain('by-hand');
		expect(text).toContain('@host = dev.example.com');
	});

	test('no credential is written in the description of an API, nor in a collection', async () => {
		const sources = [
			{
				name: 'one',
				text: `@apiPassword = by-hand-1
### Log in
POST https://ana:by-hand-2@api.example.com/login
Content-Type: application/json
Proxy-Authorization: Basic by-hand-3

{"user":"ana","password":"by-hand-4","other":[{"token":"by-hand-5"}],"again":"{{apiPassword}}"}

### Note
POST https://api.example.com/note
Content-Type: application/xml

<a><password>by-hand-6</password></a>
`,
			},
		];
		const { text } = await toOpenApi('x', sources);

		expect(text).not.toContain('by-hand');
		expect(text).toContain('https://api.example.com');
		expect(toPostman('x', sources).text).not.toContain('by-hand-1');
	});

	test('a part of a form keeps its type there and back', async () => {
		const body = [
			'--zz',
			'Content-Disposition: form-data; name="meta"',
			'Content-Type: application/json',
			'',
			'{"a":1}',
			'--zz--',
		].join('\n');
		const { text } = toPostman('x', [
			{
				name: 'one',
				text: `### a\nPOST https://x.example\nContent-Type: multipart/form-data; boundary=zz\n\n${body}\n`,
			},
		]);
		const back = await readImport(text);

		expect('plan' in back && back.plan.files[0]?.text).toContain(
			'name="meta"\nContent-Type: application/json\n',
		);
	});
});
