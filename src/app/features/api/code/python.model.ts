import {
	type CodeRequest,
	quoteAsJson,
	type Text,
	writerOf,
} from './code-request.model.ts';

const write = writerOf({
	join: '+',
	quote: quoteAsJson,
	env: (name) => `os.environ["${name}"]`,
});

const isAscii = (text: string) => !/\P{ASCII}/u.test(text);

/** A user or a password: `requests` takes text for Latin-1, so it is given bytes. */
const bytes = (text: Text) => {
	const written = write(text);

	if (text.every((piece) => typeof piece === 'string' && isAscii(piece)))
		return written;

	return text.length > 1 ? `(${written}).encode()` : `${written}.encode()`;
};

/**
 * Writes a request with the `requests` of Python.
 *
 * @param request - the request
 *
 * @returns the program
 */
export const toPython = (request: CodeRequest) => {
	const { body, follow, headers, method, timeoutMs, url, user } = request;
	const given: string[] = [];
	let usesEnv = false;
	const text = (value: Text, indent?: string) => {
		usesEnv ||= value.some((piece) => typeof piece !== 'string');

		return write(value, indent);
	};

	if (headers.length > 0)
		given.push(
			'headers={',
			...headers.map(
				({ name, value }) => `    ${text(name)}: ${text(value)},`,
			),
			'},',
		);
	if (user) {
		text([...user.name, ...user.password]);
		given.push(`auth=(${bytes(user.name)}, ${bytes(user.password)}),`);
	}
	if (body.kind === 'text')
		given.push(
			'data=(',
			`    ${text(body.text, '        ')}`,
			').encode(),',
		);
	if (body.kind === 'file')
		given.push(`data=open(${text(body.path)}, "rb"),`);
	if (body.kind === 'form')
		given.push(
			'data=[',
			...body.fields.map(
				({ name, value }) => `    (${text(name)}, ${text(value)}),`,
			),
			'],',
		);
	if (body.kind === 'multipart')
		given.push(
			'files=[',
			...body.parts.map(({ fileName, isFile, name, type, value }) => {
				const part = [
					fileName === '' ? 'None' : quoteAsJson(fileName),
					isFile ? `open(${text(value)}, "rb")` : text(value),
					...(type === '' ? [] : [quoteAsJson(type)]),
				];

				return `    (${text(name)}, (${part.join(', ')})),`;
			}),
			'],',
		);
	if (timeoutMs !== null) given.push(`timeout=${timeoutMs / 1000},`);
	if (!follow) given.push('allow_redirects=False,');

	const call = [
		'response = requests.request(',
		`    ${quoteAsJson(method)},`,
		`    ${text(url)},`,
		...given.map((line) => `    ${line}`),
		')',
	];

	return [
		...(usesEnv ? ['import os', ''] : []),
		'import requests',
		'',
		...call,
		'',
		'print(response.status_code, response.text)',
		'',
	].join('\n');
};
