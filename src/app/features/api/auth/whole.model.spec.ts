import { describe, expect, test } from 'vitest';
import { parseHttpFile } from '../../viewers/http/http.model.ts';
import { generateCode } from '../code/code.model.ts';
import { toHttpFile } from '../export/merge.model.ts';
import { toOpenApi } from '../export/openapi-export.model.ts';
import { toPostman } from '../export/postman-export.model.ts';
import { wholeRequest } from './whole.model.ts';

const FILE = `# @common-header X-Tenant: norte
# @common-header Accept: application/json
# @common-auth bearer {{secret:TOKEN}}

### people
GET https://api.example/people
X-Own: 1

### one
# @without X-Tenant
# @auth none
GET https://api.example/one

### report
# @auth digest ana {{secret:PASS}}
GET https://api.example/report

### token
# @auth oauth2 people
GET https://api.example/token
`;

const wholeOf = (at: number) => {
	const file = parseHttpFile(FILE);

	return wholeRequest(file, file.requests[at]!);
};
const headersOf = (at: number) =>
	wholeOf(at).entry.headers.map(({ name, value }) => `${name}: ${value}`);

describe('a request as it is sent', () => {
	test('has what its file gives, and the credentials as a header', () => {
		expect(headersOf(0)).toStrictEqual([
			'X-Tenant: norte',
			'Accept: application/json',
			'X-Own: 1',
			'Authorization: Bearer {{secret:TOKEN}}',
		]);
		expect(wholeOf(0).auth).toBeNull();
	});

	test('has nothing it leaves out', () => {
		expect(headersOf(1)).toStrictEqual(['Accept: application/json']);
		expect(wholeOf(1).auth).toBeNull();
	});

	test('tells the credentials that are worked out as it is sent', () => {
		expect(wholeOf(2).auth?.kind).toBe('digest');
		expect(generateCode('curl', wholeOf(2), {})?.warnings).toContain(
			'auth',
		);
	});

	test('in a program, a token is a name to fill in', () => {
		const made = generateCode('fetch', wholeOf(3), {});

		expect(made?.unknown).toStrictEqual(['people']);
		expect(made?.code).toContain('X-Tenant');
	});
});

describe('requests that leave their file', () => {
	const source = { indexes: [0], name: 'people', text: FILE };

	test('take with them what it gave them', () => {
		const { text } = toHttpFile([source]);
		const file = parseHttpFile(text);

		expect(file.common).toBeUndefined();
		expect(
			wholeRequest(file, file.requests[0]!).entry.headers,
		).toHaveLength(4);
	});

	test('go to other programs with it', async () => {
		const { text } = toPostman('People', [{ name: 'people', text: FILE }]);

		expect(text).toContain('norte');
		expect(text).toContain('"digest"');
		expect(text).toContain('"oauth2"');
		const { text: api } = await toOpenApi('People', [
			{ name: 'people', text: FILE },
		]);

		expect(api).toContain('digestAuth');
	});
});
