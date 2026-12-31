import { describe, expect, test } from 'vitest';
import { fromCurl, toCurl } from './curl.model.ts';
import { parseHttpFile } from './http.model.ts';
import { fromPostman } from './postman.model.ts';
import {
	lookUp,
	madeByRuns,
	optionsFor,
	type TemplateContext,
	variablesInUse,
} from './template.model.ts';

describe('curl', () => {
	test('what a browser copies is read', () => {
		expect(
			fromCurl(`curl 'https://a.example.com/x?y=1' \\
  -H 'content-type: application/json' \\
  -H "X-Quote: say \\"hi\\"" \\
  --data-raw $'{"a":"it\\'s"}' --compressed`),
		).toEqual({
			body: '{"a":"it\'s"}',
			method: 'POST',
			url: 'https://a.example.com/x?y=1',
			headers: [
				['content-type', 'application/json'],
				['X-Quote', 'say "hi"'],
			],
		});
	});

	test('its options say the method, the user, the form and the query', () => {
		expect(fromCurl('curl -XDELETE -u me:pw example.com')).toEqual({
			body: null,
			headers: [['Authorization', 'Basic me:pw']],
			method: 'DELETE',
			url: 'http://example.com',
		});
		expect(fromCurl('curl -G http://x -d a=1 -d b=2')?.url).toBe(
			'http://x?a=1&b=2',
		);
		expect(fromCurl('curl http://x -F photo=@in/a.png')?.body).toContain(
			'filename="a.png"\n\n< in/a.png',
		);
		expect(fromCurl('curl -o out.txt -sSL http://x')).toMatchObject({
			method: 'GET',
			url: 'http://x',
		});
		expect(fromCurl('https://curl.example.com')).toBeNull();
		expect(fromCurl('curl --help')).toBeNull();
	});

	test('a request is written as one, with its secrets by name', () => {
		const command = toCurl(
			{
				body: '{"a":"it\'s"}',
				method: 'POST',
				url: 'https://{{host}}/x',
				headers: [
					['Authorization', 'Bearer {{token}}'],
					['A', '{{unknown}}'],
				],
			},
			{ host: 'h.example.com', token: '{{secret:T}}' },
		);

		expect(command).toContain("curl -X POST 'https://h.example.com/x'");
		expect(command).toContain("-H 'Authorization: Bearer {{secret:T}}'");
		expect(fromCurl(command)).toMatchObject({
			body: '{"a":"it\'s"}',
			headers: [
				['Authorization', 'Bearer {{secret:T}}'],
				['A', '{{unknown}}'],
				['Content-Type', 'application/x-www-form-urlencoded'],
			],
		});
	});
});

describe('a collection of Postman', () => {
	const script = (listen: string, exec: string[]) => ({
		listen,
		script: { exec },
	});
	const collection = {
		auth: { bearer: [{ key: 'token', value: '{{t}}' }], type: 'bearer' },
		info: { name: 'Demo' },
		variable: [{ key: 'host', value: 'https://a.example.com' }],
		item: [
			{
				name: 'Users',
				item: [
					{
						name: 'One',
						event: [
							script('prerequest', ['a();']),
							script('test', ['b();', 'c();']),
						],
						request: {
							method: 'GET',
							header: [
								{ key: 'A', value: '1' },
								{ disabled: true, key: 'B', value: '2' },
							],
							url: {
								raw: '{{host}}/users/:id?x=1&y=2',
								variable: [{ key: 'id', value: '' }],
								query: [
									{ key: 'x', value: '1' },
									{ disabled: true, key: 'y', value: '2' },
								],
							},
						},
					},
				],
			},
			{
				name: 'Log in',
				request: {
					auth: { type: 'noauth' },
					method: 'POST',
					url: '{{host}}/token',
					body: {
						mode: 'urlencoded',
						urlencoded: [{ key: 'grant', value: 'a b' }],
					},
				},
			},
		],
	};

	test('becomes a file with its folders, scripts and variables', () => {
		const made = fromPostman(JSON.stringify(collection));
		const file = parseHttpFile(made?.text ?? '');

		expect(made).toMatchObject({ count: 2, name: 'Demo' });
		expect(file.variables).toEqual({ host: 'https://a.example.com' });
		expect(file.requests[0]).toMatchObject({
			after: 'b();\nc();',
			before: 'a();',
			name: 'Users / One',
			offParams: [{ text: 'y=2' }],
			url: '{{host}}/users/{{id}}?x=1',
			headers: [
				{ name: 'Authorization', value: 'Bearer {{t}}' },
				{ isOff: false, name: 'A' },
				{ isOff: true, name: 'B' },
			],
		});
		expect(file.requests[1]).toMatchObject({
			body: 'grant=a+b',
			name: 'Log in',
			headers: [
				{
					name: 'Content-Type',
					value: 'application/x-www-form-urlencoded',
				},
			],
		});
	});

	test('what is not one is told', () => {
		expect(fromPostman('nope')).toBeNull();
		expect(fromPostman('{"a":1}')).toBeNull();
	});
});

describe('the names in a request', () => {
	const context: TemplateContext = {
		answers: ['login'],
		secrets: [
			{ hosts: ['a.example.com'], isTemporary: false, name: 'API_TOKEN' },
		],
		texts: {
			answer: 'answer',
			dynamic: 'dynamic',
			hidden: 'hidden',
			secret: 'secret',
			temporary: 'temporary',
			unknown: 'unknown',
			unknownSecret: 'no secret',
			sources: {
				environment: 'environment',
				file: 'file',
				global: 'global',
				run: 'run',
				session: 'session',
			},
			create: (name) => `create ${name}`,
			createSecret: (name) => `secret ${name}`,
			sentTo: (hosts) => `to ${hosts}`,
		},
		variables: [
			{ name: 'host', source: 'environment', value: 'qa.example.com' },
			{ name: 'token', source: 'global', value: '{{secret:API_TOKEN}}' },
		],
		onCreate: () => undefined,
	};

	test('say what they stand for, and never the value of a secret', () => {
		expect(lookUp(' host ', context)).toMatchObject({
			kind: 'known',
			title: 'qa.example.com',
		});
		expect(lookUp('token', context)).toMatchObject({
			kind: 'secret',
			title: 'hidden',
		});
		expect(lookUp('secret:API_TOKEN', context).detail).toBe(
			'hidden · to a.example.com',
		);
		expect(lookUp('secret:OTHER', context).kind).toBe('unknown');
		expect(lookUp('secret:OTHER', { ...context, secrets: null }).kind).toBe(
			'secret',
		);
		expect(lookUp('$guid', context).kind).toBe('known');
		expect(lookUp('login.response.body.$.a', context).kind).toBe('known');
		expect(lookUp('other.response.body.$.a', context).kind).toBe('unknown');
	});

	test('are offered as they are typed, always written between braces', () => {
		const typed = (text: string) =>
			optionsFor(text, context).map(
				({ insert, label }) => insert ?? label,
			);

		expect(typed('to')).toEqual([
			'{{token}}',
			'{{secret:API_TOKEN}}',
			'create to',
			'secret TO',
		]);
		expect(typed('secret:')).toEqual(['{{secret:API_TOKEN}}']);
		expect(typed('host')).toEqual(['{{host}}']);
	});

	test('what the runs of the file leave may be named before they ran', () => {
		const { requests } = parseHttpFile(
			[
				'# @name login',
				'# @save TOKEN = $.t secret a.example.com',
				'# @save id = $.id',
				'POST https://x/token',
				'< {%',
				"pm.variables.set('page', 1); pm.secrets.set('OTHER', 'x')",
				'%}',
			].join('\n'),
		);

		expect(madeByRuns(requests)).toEqual({
			variables: ['id', 'page'],
			secrets: [
				{ allowedHosts: ['a.example.com'], name: 'TOKEN' },
				{ allowedHosts: [], name: 'OTHER' },
			],
		});
		// a value that is there already is the one told
		expect(
			variablesInUse({
				file: { page: '7' },
				http: undefined,
				made: ['page', 'id'],
			}),
		).toEqual([
			{ name: 'id', source: 'run', value: '' },
			{ name: 'page', source: 'file', value: '7' },
		]);
	});
});
