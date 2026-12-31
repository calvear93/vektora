import { describe, expect, test } from 'vitest';
import {
	addRequest,
	copyRequest,
	paramsOf,
	putHeader,
	removeRequest,
	replaceRequest,
	requestText,
	setAuth,
	setBody,
	setCommon,
	setDepends,
	setExamples,
	setHeader,
	setNoCookies,
	setOptions,
	setParams,
	setProtos,
	setSaves,
	setScript,
	setTarget,
	setTitle,
	setWithout,
	writeAuth,
} from './http-edit.model.ts';
import { parseHttpFile } from './http.model.ts';

const FILE = `# of the demo
@host = api.example.com

### Log in
# keep this
POST https://{{host}}/token HTTP/1.1
Accept: */*
# X-Off: later

a=1

### Users
GET https://{{host}}/users?page=2
`;

const first = (text: string) => parseHttpFile(text).requests[0]!;

describe('editing a request changes its lines and no other', () => {
	test('its method and its address', () => {
		expect(setTarget(FILE, 0, { method: 'PUT' })).toBe(
			FILE.replace('POST https', 'PUT https'),
		);
		expect(setTarget(FILE, 1, { url: 'http://x' })).toBe(
			FILE.replace('https://{{host}}/users?page=2', 'http://x'),
		);
		expect(setTarget(FILE, 9, { url: 'x' })).toBe(FILE);
	});

	test('lines that end as in Windows stay so', () => {
		const windows = FILE.replaceAll('\n', '\r\n');

		expect(setTarget(windows, 0, { method: 'PUT' })).toBe(
			windows.replace('POST https', 'PUT https'),
		);
	});

	test('its headers: changed, off, taken away and added after the last', () => {
		expect(
			setHeader(FILE, 0, 0, { isOff: true, name: 'Accept', value: 'x' }),
		).toBe(FILE.replace('Accept: */*', '# Accept: x'));
		expect(setHeader(FILE, 0, 1, null)).toBe(
			FILE.replace('# X-Off: later\n', ''),
		);
		expect(
			setHeader(FILE, 0, 2, { isOff: false, name: 'A', value: 'b' }),
		).toBe(FILE.replace('later\n', 'later\nA: b\n'));
		expect(
			setHeader(FILE, 1, 0, { isOff: false, name: 'A', value: 'b' }),
		).toBe(FILE.replace('page=2\n', 'page=2\nA: b\n'));
		// a name that is being written yet is not lost
		expect(
			first(setHeader(FILE, 0, 0, { isOff: false, name: '', value: 'v' }))
				.headers[0],
		).toMatchObject({ name: '', value: 'v' });
		expect(putHeader(FILE, 0, 'accept', 'x')).toBe(
			FILE.replace('*/*', 'x'),
		);
		expect(putHeader(FILE, 0, 'X-None', null)).toBe(FILE);
	});

	test('its parameters, with the ones that are off', () => {
		const text = setParams(FILE, 1, [
			{ isOff: false, name: 'q', value: 'a & {{b c}} #1' },
			{ isOff: true, name: 'page', value: '2' },
		]);

		expect(text).toBe(
			FILE.replace(
				'users?page=2',
				'users?q=a%20%26%20{{b c}}%20%231',
			).replace('%231\n', '%231\n# ?page=2\n'),
		);
		expect(paramsOf(parseHttpFile(text).requests[1]!)).toEqual([
			{ isOff: false, name: 'q', value: 'a & {{b c}} #1' },
			{ isOff: true, name: 'page', value: '2' },
		]);
		expect(
			setParams(text, 1, [{ isOff: false, name: 'page', value: '2' }]),
		).toBe(FILE);
		expect(paramsOf({ offParams: [], url: 'http://x' })).toEqual([]);
	});

	test('its body: changed, taken away, and given to one without', () => {
		expect(setBody(FILE, 0, '{\n}')).toBe(FILE.replace('a=1', '{\n}'));
		expect(first(setBody(FILE, 0, null)).body).toBeNull();
		expect(setBody(FILE, 1, 'x')).toBe(`${FILE}\nx\n`);
		expect(first(setBody('GET http://x', 0, 'b')).body).toBe('b');
	});

	test('its scripts, that go around it', () => {
		const text = setScript(
			setScript(FILE, 0, 'before', 'one();'),
			0,
			'after',
			'two();\nthree();',
		);

		expect(first(text)).toMatchObject({
			after: 'two();\nthree();',
			before: 'one();',
			body: 'a=1',
		});
		expect(parseHttpFile(text).requests[1]?.name).toBe('Users');
		expect(first(setBody(text, 0, 'b=2'))).toMatchObject({
			after: 'two();\nthree();',
			body: 'b=2',
		});
		// a body given to one that only has a script goes before it
		expect(
			first(setBody('GET http://x\n> {% a() %}', 0, 'body')),
		).toMatchObject({ after: 'a()', body: 'body' });
		expect(
			setScript(setScript(text, 0, 'before', ''), 0, 'after', '').replace(
				'a=1\n\n\n',
				'a=1\n\n',
			),
		).toBe(FILE);
	});

	test('what it keeps, what it depends on and how it is sent', () => {
		const save = {
			hosts: ['a.example.com'],
			isSecret: true,
			name: 'TOKEN',
			path: '$.t',
		};
		const kept = setSaves(FILE, 0, [
			save,
			{ hosts: [], isSecret: false, name: 'id', path: '$.id' },
		]);

		expect(kept).toContain(
			'# @save TOKEN = $.t secret a.example.com\n# @save id = $.id\nPOST',
		);
		expect(first(kept).saves[0]).toEqual(save);
		expect(setSaves(kept, 0, [])).toBe(FILE);

		const depends = setDepends(FILE, 1, [0]);

		expect(first(depends).id).toBe('log-in');
		expect(parseHttpFile(depends).requests[1]?.depends).toEqual(['log-in']);
		expect(setDepends(depends, 1, [])).toBe(
			FILE.replace('POST', '# @name log-in\nPOST'),
		);

		const options = setOptions(FILE, 1, { follow: true, timeoutMs: 500 });

		expect(parseHttpFile(options).requests[1]).toMatchObject({
			follow: true,
			timeoutMs: 500,
		});
		expect(setOptions(options, 1, { follow: false, timeoutMs: null })).toBe(
			FILE,
		);
	});
});

describe('the requests of a file', () => {
	test('one is called something else', () => {
		expect(setTitle(FILE, 1, 'All')).toBe(
			FILE.replace('### Users', '### All'),
		);
		expect(setTitle('@a = 1\nGET http://x', 0, 'New')).toBe(
			'@a = 1\n### New\nGET http://x',
		);
	});

	test('one is added, copied and taken away', () => {
		const added = addRequest(FILE, '### New\nGET http://x');

		expect(parseHttpFile(added).requests.map(({ name }) => name)).toEqual([
			'Log in',
			'Users',
			'New',
		]);
		expect(removeRequest(added, 2).trimEnd()).toBe(FILE.trimEnd());
		expect(removeRequest(FILE, 0)).toBe(
			'# of the demo\n@host = api.example.com\n\n### Users\nGET https://{{host}}/users?page=2\n',
		);
		// what the first one had over it is of the file
		expect(removeRequest('@a = 1\nGET http://x\n', 0)).toContain('@a = 1');

		const named = setDepends(FILE, 1, [0]);
		const copy = parseHttpFile(copyRequest(named, 0, 'Copy')).requests[2];

		expect(copy).toMatchObject({ id: '', body: 'a=1', name: 'Copy' });
	});

	test('one is put in the place of another, with its scripts left', () => {
		const text = replaceRequest(setScript(FILE, 0, 'after', 'x();'), 0, {
			body: null,
			headers: [['A', 'b']],
			method: 'GET',
			url: 'http://y',
		});

		expect(first(text)).toMatchObject({
			after: 'x();',
			body: null,
			headers: [{ isOff: false, name: 'A', value: 'b' }],
			method: 'GET',
			name: 'Log in',
			url: 'http://y',
		});
	});

	test('a gRPC request says where its messages are read from', () => {
		const file = '### Hi\nGRPC localhost/a.B/C\n\n{}\n';
		const text = setProtos(file, 0, {
			paths: ['../shared'],
			protos: ['a b.proto', 'c.proto'],
		});

		expect(first(text)).toMatchObject({
			body: '{}',
			messages: [{ ends: false, text: '{}', waits: false }],
			method: 'GRPC',
			protoPaths: ['../shared'],
			protos: ['a b.proto', 'c.proto'],
		});
		expect(setProtos(text, 0, { paths: [], protos: [] })).toBe(file);
	});

	test('who it says it is, and what it leaves out of its file', () => {
		const auth = {
			accessKey: 'AK',
			kind: 'aws',
			region: 'us-east-1',
			secretKey: '{{ secret:KEY }}',
			service: 's3',
			session: '',
		} as const;
		let text = setAuth(FILE, 1, auth);

		text = setWithout(text, 1, ['Accept', 'X-A']);
		text = setNoCookies(text, 1, true);

		expect(parseHttpFile(text).requests[1]).toMatchObject({
			auth,
			noCookies: true,
			without: ['Accept', 'X-A'],
		});

		text = setNoCookies(
			setWithout(setAuth(text, 1, null), 1, []),
			1,
			false,
		);
		expect(text).toBe(FILE);
	});

	test('each way to say who one is reads as it was written', () => {
		for (const auth of [
			{ kind: 'none' },
			{ kind: 'basic', password: 'a b', user: '{{ user }}' },
			{ kind: 'digest', password: '', user: 'ana' },
			{ kind: 'bearer', token: '{{secret:T}}' },
			{ kind: 'oauth2', name: 'the main one' },
			{ kind: 'unknown', text: 'magic word' },
		] as const)
			expect(first(setAuth(FILE, 0, auth)).auth, writeAuth(auth)).toEqual(
				auth,
			);
	});

	test('what all of them have in common goes before the first one', () => {
		const common = {
			auth: { kind: 'bearer', token: '{{secret:T}}' },
			headers: [
				{ name: 'Accept', value: 'a/b' },
				{ name: '', value: 'no name' },
			],
		} as const;
		const text = setCommon(FILE, common);

		expect(text).toContain(
			'# of the demo\n# @common-header Accept: a/b\n# @common-auth bearer {{secret:T}}\n\n@host',
		);
		expect(parseHttpFile(text).requests).toHaveLength(2);
		expect(setCommon(text, common)).toBe(text);
		expect(setCommon(text, { auth: null, headers: [] })).toBe(
			FILE.replace('@host', '\n@host'),
		);

		// a file with only a request, on its first line
		const one = setCommon('GET http://x\r\n', common);

		expect(one).toBe(
			'# @common-header Accept: a/b\r\n# @common-auth bearer {{secret:T}}\r\n\r\nGET http://x\r\n',
		);
		expect(parseHttpFile(one).common?.headers).toHaveLength(1);
		// it is of the file: it is not copied with the request, nor goes with it
		expect(requestText(one, 0)).toBe('###\nGET http://x\n');
		expect(removeRequest(one, 0)).toContain('@common-auth bearer');
		expect(
			removeRequest(
				'# @name a\n# @common-header A: b\nGET http://x\n',
				0,
			),
		).toBe('# @common-header A: b');
	});
});

describe('answers kept as examples', () => {
	const FILE = '### A\nGET http://a\n\n### B\nPOST http://b\n\n{"a":1}\n';

	test('they are said at the end, and are not sent', () => {
		const one = setExamples(FILE, 0, ['./a.200.json']);
		const both = setExamples(one, 1, ['./b.json', './b 2.json']);

		expect(both).toBe(
			'### A\nGET http://a\n\n<> ./a.200.json\n\n### B\nPOST http://b\n\n{"a":1}\n\n<> ./b.json\n<> ./b 2.json\n',
		);

		const { requests } = parseHttpFile(both);

		expect(requests.map(({ body }) => body)).toStrictEqual([
			null,
			'{"a":1}',
		]);
		expect(requests[1]?.examples?.map(({ path }) => path)).toStrictEqual([
			'./b.json',
			'./b 2.json',
		]);
	});

	test('the body changes beside them, and they go one by one', () => {
		const kept = setExamples(FILE, 1, ['./b.json', './c.json']);
		const changed = setBody(kept, 1, '{"a":2}');

		expect(parseHttpFile(changed).requests[1]).toMatchObject({
			body: '{"a":2}',
			examples: [{ path: './b.json' }, { path: './c.json' }],
		});
		expect(
			parseHttpFile(setBody(changed, 1, null)).requests[1],
		).toMatchObject({ body: null, examples: [{}, {}] });
		expect(
			parseHttpFile(setExamples(changed, 1, ['./c.json'])).requests[1]
				?.examples,
		).toHaveLength(1);
		expect(
			parseHttpFile(setExamples(changed, 1, [])).requests[1]?.examples,
		).toBeUndefined();
	});
});
