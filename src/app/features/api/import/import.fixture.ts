/*
 * Files as other programs write them, with invented data. Every credential has a value
 * that is looked for in what is made of them.
 */

export const TOKEN = 'invented-token-0123456789';
export const PASSWORD = 'invented-pass-0123456789';
export const KEY = 'invented-key-0123456789';

export const OPENAPI = `
openapi: 3.1.0
info: { title: Clinic API, version: 1.2.0 }
servers:
  - url: https://{place}.clinic.example/v1/
    variables: { place: { default: api } }
  - url: https://test.clinic.example/v1
security: [{ token: [] }]
tags: [{ name: people }]
paths:
  /people/{id}:
    parameters:
      - { name: id, in: path, required: true, schema: { type: string }, example: p-1 }
    get:
      tags: [people]
      summary: Read a person
      parameters:
        - { name: fields, in: query, schema: { type: string, enum: [all, few] } }
        - { name: lang, in: query, required: true, schema: { type: string, default: es } }
        - { name: X-Trace, in: header, schema: { type: string, format: uuid } }
    put:
      tags: [people]
      operationId: savePerson
      security: [{ basic: [] }]
      requestBody:
        $ref: '#/components/requestBodies/Person'
      callbacks: { done: {} }
    trace: { summary: Trace }
  /people:
    post:
      security: [{ key: [] }]
      summary: Add
      requestBody:
        content:
          multipart/form-data:
            schema:
              type: object
              properties:
                name: { type: string, example: Ana }
                photo: { type: string, format: binary }
  /login:
    post:
      security: []
      summary: Log in
      requestBody:
        content:
          application/x-www-form-urlencoded:
            schema:
              properties:
                user: { example: ana }
                password: { example: ${PASSWORD} }
  /away:
    get: { $ref: 'https://other.example/spec.yaml#/x', summary: Away }
    post:
      summary: Send away
      requestBody:
        content:
          application/json:
            schema: { $ref: 'https://other.example/spec.yaml#/Person' }
webhooks: { changed: {} }
components:
  requestBodies:
    Person:
      content:
        text/plain: {}
        application/json:
          schema: { $ref: '#/components/schemas/Person' }
  schemas:
    Base:
      type: object
      properties:
        id: { type: string, readOnly: true }
        born: { type: string, format: date }
    Person:
      allOf:
        - $ref: '#/components/schemas/Base'
        - type: object
          properties:
            name: { type: [string, 'null'], example: Ana }
            age: { type: integer, minimum: 18 }
            active: { type: boolean }
            tags: { type: array, items: { type: string } }
            mother: { $ref: '#/components/schemas/Person' }
            contact:
              oneOf:
                - { type: object, properties: { mail: { type: string, format: email } } }
  securitySchemes:
    token: { type: http, scheme: bearer }
    basic: { type: http, scheme: basic }
    key: { type: apiKey, in: header, name: X-Clinic }
`;

export const SWAGGER = {
	basePath: '/v2',
	consumes: ['application/json'],
	host: 'old.example',
	info: { title: 'Old API', version: '1' },
	schemes: ['http', 'https'],
	securityDefinitions: { key: { in: 'query', name: 'k', type: 'apiKey' } },
	swagger: '2.0',
	definitions: {
		Pet: { properties: { name: { example: 'Rex', type: 'string' } } },
	},
	paths: {
		'/pets': {
			get: {
				security: [{ key: [] }],
				summary: 'List',
				parameters: [
					{
						in: 'query',
						name: 'limit',
						required: true,
						type: 'integer',
					},
				],
			},
			post: {
				summary: 'Add',
				parameters: [
					{
						in: 'body',
						name: 'body',
						schema: { $ref: '#/definitions/Pet' },
					},
				],
			},
		},
		'/pets/{id}/photo': {
			post: {
				consumes: ['multipart/form-data'],
				summary: 'Photo',
				parameters: [
					{ in: 'path', name: 'id', required: true, type: 'string' },
					{ in: 'formData', name: 'file', type: 'file' },
					{ in: 'formData', name: 'note', type: 'string' },
				],
			},
		},
	},
};

export const INSOMNIA_4 = {
	__export_format: 4,
	_type: 'export',
	resources: [
		{ _id: 'wrk_1', parentId: null, _type: 'workspace', name: 'Shop' },
		{
			_id: 'env_1',
			parentId: 'wrk_1',
			_type: 'environment',
			data: { api: { url: 'https://shop.example' }, token: TOKEN },
			name: 'Base',
		},
		{
			_id: 'env_2',
			parentId: 'env_1',
			_type: 'environment',
			data: { api: { url: 'https://test.shop.example' } },
			name: 'Test site',
		},
		{
			_id: 'fld_1',
			parentId: 'wrk_1',
			_type: 'request_group',
			metaSortKey: 2,
			name: 'Orders',
		},
		{
			_id: 'req_1',
			parentId: 'fld_1',
			_type: 'request',
			authentication: { token: '{{ _.token }}', type: 'bearer' },
			method: 'POST',
			name: 'Add order',
			url: '{{ _.api.url }}/orders',
			body: {
				mimeType: 'application/json',
				text: '{"id": "{% uuid \'v4\' %}", "at": "{% now \'iso-8601\', \'\' %}"}',
			},
			headers: [
				{ name: 'Content-Type', value: 'application/json' },
				{ disabled: true, name: 'X-Old', value: '1' },
			],
			parameters: [
				{ name: 'dry', value: 'yes & no' },
				{ disabled: true, name: 'page', value: '2' },
			],
		},
		{
			_id: 'req_2',
			parentId: 'wrk_1',
			_type: 'request',
			body: {},
			metaSortKey: 1,
			method: 'GET',
			name: 'First',
			url: "https://shop.example/{% response 'body', 'req_1' %}",
			authentication: {
				password: PASSWORD,
				type: 'basic',
				username: 'ana',
			},
		},
		{
			_id: 'ws',
			parentId: 'wrk_1',
			_type: 'websocket_request',
			name: 'Live',
		},
	],
};

export const INSOMNIA_5 = `
type: collection.insomnia.rest/5.0
name: Shop five
collection:
  - name: Orders
    children:
      - url: "{{ _.host }}/orders/:id"
        name: One order
        method: GET
        pathParameters: [{ name: id, value: "7" }]
        authentication: { type: apikey, key: X-Key, value: ${KEY}, addTo: header }
        scripts:
          afterResponse: insomnia.test('fine', () => {});
      - url: grpc://shop.example
        name: Call
        meta: { id: grpc-req_1 }
  - url: "{{ _.host }}/photo"
    name: Photo
    method: PUT
    body: { mimeType: image/png, fileName: ./cat.png }
environments:
  name: Base
  data: { host: https://shop.example }
`;

export const HOPPSCOTCH = [
	{
		auth: { authActive: true, authType: 'bearer', token: '<<token>>' },
		headers: [],
		name: 'Hopp',
		requests: [],
		v: 6,
		folders: [
			{
				auth: { authActive: true, authType: 'inherit' },
				folders: [],
				headers: [{ active: true, key: 'X-Folder', value: '1' }],
				name: 'Inner',
				v: 6,
				requests: [
					{
						auth: { authActive: true, authType: 'inherit' },
						endpoint: '<<url>>/form/<<id>>',
						headers: [],
						method: 'POST',
						name: 'Form',
						params: [{ active: false, key: 'q', value: 'x' }],
						preRequestScript: "pw.env.set('a', 'b');",
						testScript: '',
						body: {
							body: `a: 1\n# b: 2\npassword: ${PASSWORD}`,
							contentType: 'application/x-www-form-urlencoded',
						},
						requestVariables: [
							{ active: true, key: 'id', value: '9' },
						],
					},
				],
			},
		],
		variables: [
			{
				currentValue: '',
				initialValue: 'https://hopp.example',
				key: 'url',
			},
			{ initialValue: TOKEN, key: 'token', secret: true },
		],
	},
];

const harEntry = (
	url: string,
	request: Record<string, unknown> = {},
	kind = 'xhr',
) => ({
	_resourceType: kind,
	request: { headers: [], method: 'GET', url, ...request },
});

export const HAR = {
	log: {
		pages: [{ title: 'https://site.example/' }],
		entries: [
			harEntry('https://site.example/style.css', {}, 'stylesheet'),
			harEntry(`https://site.example/api/me?access_token=${KEY}`, {
				headers: [
					{ name: ':authority', value: 'site.example' },
					{ name: 'sec-ch-ua', value: '"x"' },
					{ name: 'Accept', value: 'application/json' },
					{ name: 'Cookie', value: `sid=${TOKEN}; theme=dark` },
				],
			}),
			harEntry('https://site.example/api/login', {
				method: 'POST',
				postData: {
					mimeType: 'application/json',
					text: JSON.stringify({ password: PASSWORD, user: 'ana' }),
				},
			}),
			harEntry('https://site.example/api/login', {
				method: 'POST',
				postData: {
					mimeType: 'application/json',
					text: JSON.stringify({ password: PASSWORD, user: 'ana' }),
				},
			}),
			harEntry('wss://site.example/live'),
			harEntry('data:text/plain,hi'),
		],
	},
};

export const POSTMAN = {
	auth: {
		bearer: [{ key: 'token', value: TOKEN }],
		type: 'bearer',
	},
	info: {
		name: 'Post office',
		schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
	},
	item: [
		{
			name: 'Letters',
			item: [
				{
					name: 'Send',
					event: [
						{
							listen: 'test',
							script: {
								exec: [
									"pm.test('sent', () => pm.response.to.have.status(201));",
								],
							},
						},
					],
					request: {
						method: 'POST',
						body: {
							mode: 'raw',
							options: { raw: { language: 'json' } },
							raw: JSON.stringify(
								{ apiKey: KEY, to: '{{person}}' },
								null,
								2,
							),
						},
						header: [
							{ key: 'X-On', value: '1' },
							{ disabled: true, key: 'X-Off', value: '2' },
						],
						url: {
							raw: '{{base url}}/letters?fast=yes&slow=no',
							query: [
								{ key: 'fast', value: 'yes' },
								{ disabled: true, key: 'slow', value: 'no' },
							],
						},
					},
				},
				{
					name: 'Upload',
					request: {
						method: 'PUT',
						url: 'https://post.example/upload',
						auth: {
							type: 'basic',
							basic: [
								{ key: 'username', value: 'ana' },
								{ key: 'password', value: PASSWORD },
							],
						},
						body: {
							mode: 'formdata',
							formdata: [
								{ key: 'note', type: 'text', value: 'hi' },
								{
									key: 'photo',
									src: './cat.png',
									type: 'file',
								},
							],
						},
					},
				},
			],
		},
		{
			name: 'Signed',
			request: {
				auth: { awsv4: [], type: 'awsv4' },
				method: 'GET',
				url: 'https://post.example/signed',
			},
		},
	],
	variable: [
		{ key: 'person', value: 'Ana' },
		{ key: 'host', value: 'https://post.example' },
	],
};
