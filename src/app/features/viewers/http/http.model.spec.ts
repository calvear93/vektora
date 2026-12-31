import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
	headerOf,
	parseHttpFile,
	readBody,
	statusTone,
	wholeAuth,
	wholeHeaders,
} from './http.model.ts';

const FILE = `# the service of the demo
@host = api.example.com
@version=v1

### List the users
GET https://{{host}}/{{version}}/users HTTP/1.1
Authorization: Bearer {{secret:API_TOKEN}}
Accept: application/json
// not a header

###
POST https://{{host}}/users
Content-Type: application/json

{
  "name": "Ana",
  "note": "### inside a line is no separator"
}

### Only an address
https://{{host}}/health
`;

describe('a .http file', () => {
	test('gives its variables and its requests', () => {
		const { requests, variables } = parseHttpFile(FILE);

		expect(variables).toStrictEqual({
			host: 'api.example.com',
			version: 'v1',
		});
		expect(requests.map(({ name }) => name)).toStrictEqual([
			'List the users',
			'POST https://{{host}}/users',
			'Only an address',
		]);
		expect(requests[0]).toMatchObject({
			body: null,
			line: 6,
			method: 'GET',
			url: 'https://{{host}}/{{version}}/users',
			headers: [
				{ name: 'Authorization', value: 'Bearer {{secret:API_TOKEN}}' },
				{ name: 'Accept', value: 'application/json' },
			],
		});
		expect(requests[2]).toMatchObject({
			method: 'GET',
			url: 'https://{{host}}/health',
		});
	});

	test('a body is what follows the empty line, as it was written', () => {
		const [, post] = parseHttpFile(FILE).requests;

		expect(headerOf(post!, 'content-type')).toBe('application/json');
		expect(JSON.parse(post?.body ?? '')).toStrictEqual({
			name: 'Ana',
			note: '### inside a line is no separator',
		});
	});

	test('CRLF, a small method and a file with nothing are read', () => {
		expect(
			parseHttpFile('post http://x/y\r\nA: b\r\n\r\nbody\r\n')
				.requests[0],
		).toMatchObject({
			body: 'body',
			headers: [{ name: 'A', value: 'b' }],
			method: 'POST',
			url: 'http://x/y',
		});
		expect(parseHttpFile('')).toStrictEqual({
			requests: [],
			variables: {},
		});
		expect(parseHttpFile('# only words\n@a = 1\n').requests).toHaveLength(
			0,
		);
	});
});

describe('the core and the interface read the same', () => {
	test.each(['chain', 'common', 'examples', 'live', 'plain'])(
		'%s.http',
		(name) => {
			const read = (kind: string) =>
				readFileSync(`fixtures/http/${name}.${kind}`, 'utf8');
			const { common, requests, variables } = parseHttpFile(read('http'));

			expect({
				variables: Object.entries(variables),
				...(common && {
					common: {
						auth: common.auth,
						headers: common.headers.map((one) => [
							one.name,
							one.value,
						]),
					},
				}),
				requests: requests.map((entry) => ({
					id: entry.id,
					after: entry.after,
					before: entry.before,
					body: entry.body,
					depends: entry.depends,
					follow: entry.follow,
					line: entry.line,
					method: entry.method,
					name: entry.name,
					saves: entry.saves,
					timeoutMs: entry.timeoutMs,
					url: entry.url,
					// only the ones that say something of a live request
					...(entry.messages.length > 0 && {
						messages: entry.messages,
					}),
					...(entry.protos.length > 0 && { protos: entry.protos }),
					...(entry.examples && {
						examples: entry.examples.map(({ path }) => path),
					}),
					...(entry.auth && { auth: entry.auth }),
					...(entry.without && { without: entry.without }),
					...(entry.noCookies && { noCookies: true }),
					...(entry.protoPaths.length > 0 && {
						protoPaths: entry.protoPaths,
					}),
					// what is off is only there to be turned on
					headers: entry.headers
						.filter(({ isOff }) => !isOff)
						.map((header) => [header.name, header.value]),
				})),
			}).toEqual(JSON.parse(read('json')));
		},
	);
});

describe('what the requests of a file have in common', () => {
	const file = parseHttpFile(
		readFileSync('fixtures/http/common.http', 'utf8'),
	);
	const whole = (index: number) => {
		const entry = file.requests[index]!;

		return {
			auth: wholeAuth(file, entry),
			headers: wholeHeaders(file, entry).map(
				({ isCommon, name, value }) =>
					`${isCommon ? '+' : ''}${name}: ${value}`,
			),
		};
	};

	test('is taken, but for what one writes otherwise or leaves out', () => {
		expect(whole(0)).toStrictEqual({
			auth: {
				auth: { kind: 'bearer', token: '{{ secret:TOKEN }}' },
				isCommon: true,
			},
			headers: [
				'+Accept: application/json',
				'+X-Tenant: {{tenant}}',
				'+X-Trace: a: b',
			],
		});
		expect(whole(1).headers).toStrictEqual([
			'+Accept: application/json',
			'+X-Trace: a: b',
			'x-tenant: south',
		]);
		expect(whole(2)).toStrictEqual({
			auth: { auth: { kind: 'none' }, isCommon: false },
			headers: [],
		});
	});

	test('an Authorization of its own is who it says it is', () => {
		const own = parseHttpFile(
			'# @common-auth bearer x\nGET http://a\nauthorization: Basic y\n',
		);

		expect(wholeAuth(own, own.requests[0]!)).toBeNull();
	});

	test('what is of http is not of MQTT, and a way of its own weighs more', () => {
		const other = parseHttpFile(
			'# @common-header Authorization: a\n# @common-auth bearer x\nMQTT mqtt://a\n\n###\nGET http://a\n\n###\n# @auth bearer y\nGET http://a\n',
		);
		const [mqtt, plain, own] = other.requests;

		expect(wholeHeaders(other, mqtt!)).toStrictEqual([]);
		expect(wholeAuth(other, mqtt!)).toBeNull();
		expect(wholeHeaders(other, plain!)).toHaveLength(1);
		expect(wholeAuth(other, plain!)).toBeNull();
		expect(wholeHeaders(other, own!)).toStrictEqual([]);
		expect(wholeAuth(other, own!)?.isCommon).toBe(false);
	});

	test('a file that says nothing of the kind has nothing of it', () => {
		expect(parseHttpFile('# @commons x\nGET http://a')).not.toHaveProperty(
			'common',
		);
	});
});

describe('an answer', () => {
	test('JSON is set out on its lines, and the rest is left', () => {
		expect(readBody('{"a":[1,2]}', 'application/json')).toStrictEqual({
			name: 'response.json',
			text: '{\n  "a": [\n    1,\n    2\n  ]\n}',
		});
		expect(readBody(' [1]', 'text/plain').name).toBe('response.json');
		// an identifier with more digits than a number holds is not another one
		expect(
			readBody('{"id":9007199254740993123}', 'application/json').text,
		).toBe('{\n  "id": 9007199254740993123\n}');
		expect(readBody('{broken', 'application/json')).toStrictEqual({
			name: 'response.txt',
			text: '{broken',
		});
		expect(readBody('<p>x</p>', 'text/html; charset=utf-8').name).toBe(
			'response.html',
		);
		expect(readBody('plain', '').name).toBe('response.txt');
	});

	test('its status says how it went', () => {
		expect([200, 204, 302, 404, 503].map(statusTone)).toStrictEqual([
			'success',
			'success',
			'info',
			'warning',
			'danger',
		]);
	});
});

test('a value kept from a key with blanks is read whole', () => {
	const { requests } = parseHttpFile(
		'# @save ONE = $.a["b c"].d secret api.example.com\n# @save TWO = $.x\nGET http://x',
	);

	expect(requests[0].saves).toStrictEqual([
		{
			hosts: ['api.example.com'],
			isSecret: true,
			name: 'ONE',
			path: '$.a["b c"].d',
		},
		{ hosts: [], isSecret: false, name: 'TWO', path: '$.x' },
	]);
});
