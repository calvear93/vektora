import {
	type CodeRequest,
	dispositionOf,
	plainOf,
	quoteAsJson,
	type Text,
	writerOf,
} from './code-request.model.ts';

const write = writerOf({
	join: '+',
	quote: quoteAsJson,
	env: (name) => `os.Getenv("${name}")`,
});

const CHECK = ['if err != nil {', '\tpanic(err)', '}'];

/** The packages a program needs, and its lines. */
class Program {
	/** Adds lines, which need some packages. */
	add(lines: readonly string[], ...packages: string[]) {
		this.lines.push(...lines);
		for (const name of packages) this.#packages.add(name);
	}

	/** Writes a text, and asks for what reads the environment when it needs it. */
	text(text: Text, indent?: string) {
		if (text.some((piece) => typeof piece !== 'string'))
			this.#packages.add('os');

		return write(text, indent);
	}

	toString() {
		return [
			'package main',
			'',
			'import (',
			...[...this.#packages].toSorted().map((name) => `\t"${name}"`),
			')',
			'',
			'func main() {',
			...this.lines.map((line) => (line === '' ? '' : `\t${line}`)),
			'}',
			'',
		].join('\n');
	}

	readonly lines: string[] = [];

	readonly #packages = new Set(['fmt', 'io', 'net/http']);
}

/** Go ends a line where it could end: what joins two texts goes before it does. */
const lined = (text: string) =>
	text.replaceAll(/\n(?<indent>\t*)\+ /gu, ' +\n$<indent>');

const addMultipart = (
	program: Program,
	body: Extract<CodeRequest['body'], { kind: 'multipart' }>,
) => {
	program.add(
		['body := &bytes.Buffer{}', 'form := multipart.NewWriter(body)', ''],
		'bytes',
		'mime/multipart',
	);

	for (const part of body.parts) {
		const { isFile, type, value } = part;

		if (isFile)
			program.add(
				[
					'{',
					`\tfile, err := os.ReadFile(${program.text(value)})`,
					...CHECK.map((line) => `\t${line}`),
				],
				'os',
			);
		else program.add(['{', `\tfile := []byte(${program.text(value)})`]);

		program.add(
			[
				'\tpart, err := form.CreatePart(textproto.MIMEHeader{',
				`\t\t"Content-Disposition": {${program.text(dispositionOf(part))}},`,
				...(type === ''
					? []
					: [`\t\t"Content-Type": {${quoteAsJson(type)}},`]),
				'\t})',
				...CHECK.map((line) => `\t${line}`),
				'\tpart.Write(file)',
				'}',
			],
			'net/textproto',
		);
	}

	program.add(['form.Close()', '']);

	return 'body';
};

const addBody = (program: Program, { body }: CodeRequest) => {
	if (body.kind === 'none') return 'nil';
	if (body.kind === 'multipart') return addMultipart(program, body);
	if (body.kind === 'text') {
		program.add(
			[
				`body := strings.NewReader(${lined(program.text(body.text, '\t\t'))})`,
				'',
			],
			'strings',
		);

		return 'body';
	}
	if (body.kind === 'form') {
		program.add(
			[
				'form := url.Values{}',
				...body.fields.map(
					({ name, value }) =>
						`form.Add(${program.text(name)}, ${program.text(value)})`,
				),
				'body := strings.NewReader(form.Encode())',
				'',
			],
			'net/url',
			'strings',
		);

		return 'body';
	}

	program.add(
		[
			`file, err := os.ReadFile(${program.text(body.path)})`,
			...CHECK,
			'body := bytes.NewReader(file)',
			'',
		],
		'bytes',
		'os',
	);

	return 'body';
};

/**
 * Writes a request with the `net/http` of Go.
 *
 * @param request - the request
 *
 * @returns the program
 */
export const toGo = (request: CodeRequest) => {
	const { body, follow, headers, method, timeoutMs, url, user } = request;
	const program = new Program();
	const given = addBody(program, request);

	program.add([
		`request, err := http.NewRequest(${quoteAsJson(method)}, ${program.text(url)}, ${given})`,
		...CHECK,
	]);
	if (user)
		program.add([
			`request.SetBasicAuth(${program.text(user.name)}, ${program.text(user.password)})`,
		]);

	for (const { name, value } of headers)
		program.add([
			plainOf(name).toLowerCase() === 'host'
				? `request.Host = ${program.text(value)}`
				: `request.Header.Add(${program.text(name)}, ${program.text(value)})`,
		]);

	if (body.kind === 'form')
		program.add([
			'request.Header.Set("Content-Type", "application/x-www-form-urlencoded")',
		]);
	if (body.kind === 'multipart')
		program.add([
			'request.Header.Set("Content-Type", form.FormDataContentType())',
		]);

	program.add(['', 'client := &http.Client{}']);
	if (timeoutMs !== null)
		program.add(
			[`client.Timeout = ${timeoutMs} * time.Millisecond`],
			'time',
		);
	if (!follow)
		program.add([
			'client.CheckRedirect = func(*http.Request, []*http.Request) error {',
			'\treturn http.ErrUseLastResponse',
			'}',
		]);

	program.add([
		'',
		'response, err := client.Do(request)',
		...CHECK,
		'defer response.Body.Close()',
		'',
		'answer, err := io.ReadAll(response.Body)',
		...CHECK,
		'fmt.Println(response.StatusCode, string(answer))',
	]);

	return program.toString();
};
