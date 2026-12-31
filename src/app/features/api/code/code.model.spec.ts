import { describe, expect, test, vi } from 'vitest';
import { parseHttpFile } from '../../viewers/http/http.model.ts';
import { wholeRequest } from '../auth/whole.model.ts';
import {
	CODE_LANGUAGES,
	type CodeLanguage,
	generateCode,
	LANGUAGE_FACTS,
} from './code.model.ts';

const make = (language: CodeLanguage, text: string) => {
	const file = parseHttpFile(text);
	const { requests, variables } = file;

	return generateCode(language, wholeRequest(file, requests[0]!), variables)!;
};

const FILE = `@host = https://api.example
@key = {{secret:API_KEY}}
### one
POST {{host}}/x?q=a b
Authorization: Basic ana:{{secret:PASS}}
X-Key: {{key}}
Content-Type: application/json

{"note": "it's \\"q\\" $HOME \${x} {{unknown}}"}
`;

/** How each reads a variable of the environment. */
const READS: Record<CodeLanguage, string> = {
	axios: 'process.env.API_KEY',
	csharp: 'Environment.GetEnvironmentVariable("API_KEY")',
	curl: '$API_KEY',
	fetch: 'process.env.API_KEY',
	go: 'os.Getenv("API_KEY")',
	java: 'System.getenv("API_KEY")',
	objectscript: '$System.Util.GetEnviron("API_KEY")',
	php: 'getenv("API_KEY")',
	powershell: '$env:API_KEY',
	python: 'os.environ["API_KEY"]',
};

describe.each([...CODE_LANGUAGES])('%s', (language) => {
	test('a secret is a variable of the environment with its name', () => {
		const { code, secrets, unknown, warnings } = make(language, FILE);

		expect(code).toContain(READS[language]);
		expect(code).not.toContain('secret:');
		expect(secrets.toSorted()).toStrictEqual(['API_KEY', 'PASS']);
		expect(unknown).toStrictEqual(['unknown']);
		expect(warnings).toStrictEqual([]);
	});

	test('every kind of body is written, and the file it is of', () => {
		const head = 'POST https://api.example/x\n';
		const form = make(
			language,
			`${head}Content-Type: application/x-www-form-urlencoded\n\na=1&b=c%20d\n`,
		);
		const file = make(
			language,
			`${head}Content-Type: image/png\n\n< ./cat.png\n`,
		);
		const parts = make(
			language,
			`${head}Content-Type: multipart/form-data; boundary=x\n\n--x\nContent-Disposition: form-data; name="photo"; filename="cat.png"\n\n< ./cat.png\n--x--\n`,
		);

		expect(form.code).toMatch(/c(?: |%20)d/u);
		expect(file.code).toContain('./cat.png');
		expect(parts.code).toContain('./cat.png');
		expect(parts.code).toContain('photo');
		expect(make(language, `${head}\nhi`).code).toContain('hi');
	});

	test('what is not the name of a secret cannot be a piece of a program', () => {
		const { code, secrets } = make(
			language,
			'GET https://api.example/\nX-A: {{secret:A"\'); evil(); //}}\n',
		);

		expect(secrets).toStrictEqual([]);
		// between the quotes of its language, as any other text
		expect(code).not.toContain('A"\'); evil()');
	});

	test('it has a name, and the one of its file', () => {
		expect(LANGUAGE_FACTS[language].label).not.toBe('');
		expect(LANGUAGE_FACTS[language].file).toMatch(/\.\w+$/u);
	});
});

describe('escaping', () => {
	const HARD = `### x
POST https://api.example/
Content-Type: text/plain

it's "q" $HOME \\ %s \`b\` #{y}
`;

	test.each<[CodeLanguage, string]>([
		['python', String.raw`it's \"q\" $HOME \\ %s`],
		['java', String.raw`it's \"q\" $HOME \\ %s`],
		['go', String.raw`it's \"q\" $HOME \\ %s`],
		['csharp', String.raw`it's \"q\" $HOME \\ %s`],
		['php', String.raw`it's \"q\" \$HOME \\ %s`],
		['curl', String.raw`it'\''s "q" $HOME \ %s`],
		['objectscript', String.raw`it's ""q"" $HOME \ %s`],
		['powershell', 'it\'s `"q`" `$HOME \\ %s ``b``'],
	])('%s', (language, written) => {
		expect(make(language, HARD).code).toContain(written);
	});
});

describe('what a request says of how it is sent', () => {
	test('redirects are followed only when it says so', () => {
		const text = 'GET https://api.example/\n';

		expect(make('curl', text).code).not.toContain('--location');
		expect(make('curl', `# @follow\n${text}`).code).toContain('--location');
		expect(make('python', text).code).toContain('allow_redirects=False');
	});

	test('what a language cannot do is told', () => {
		const body = 'GET https://api.example/\n\nhi\n';
		const lines = 'POST https://api.example/\n\na\n< ./file\nb\n';

		expect(make('fetch', body).warnings).toStrictEqual(['getBody']);
		expect(make('python', body).warnings).toStrictEqual([]);
		expect(make('python', lines).warnings).toStrictEqual(['fileLines']);
	});

	test('one that stays open has no program', () => {
		const [entry] = parseHttpFile(
			'GRPC https://api.example/a.B/C',
		).requests;

		expect(
			generateCode('curl', { auth: null, entry: entry! }, {}),
		).toBeNull();
	});

	test('java asks a plain server with the version all of them know', () => {
		expect(make('java', 'GET http://localhost/').code).toContain(
			'HTTP_1_1',
		);
		expect(make('java', 'GET https://api.example/').code).not.toContain(
			'HTTP_1_1',
		);
	});
});

test('the program for fetch asks what the request says', async () => {
	const asked = vi.fn((..._given: Parameters<typeof fetch>) =>
		Promise.resolve(new Response('fine')),
	);
	const { code } = make('fetch', FILE);
	const run = new Function(
		'fetch',
		'process',
		'Buffer',
		'console',
		`return (async () => { ${code} })();`,
	) as (...given: unknown[]) => Promise<void>;

	await run(
		asked,
		{ env: { API_KEY: 'k-1', PASS: 'p"1' } },
		{ from: (text: string) => ({ toString: () => btoa(text) }) },
		{ log: vi.fn() },
	);

	const [url, options] = asked.mock.calls[0]!;

	expect(url).toBe('https://api.example/x?q=a%20b');
	expect(options).toMatchObject({
		body: '{"note": "it\'s \\"q\\" $HOME ${x} {{unknown}}"}',
		method: 'POST',
		redirect: 'manual',
	});
	expect(new Headers(options?.headers).get('authorization')).toBe(
		`Basic ${btoa('ana:p"1')}`,
	);
	expect(new Headers(options?.headers).get('x-key')).toBe('k-1');
});
