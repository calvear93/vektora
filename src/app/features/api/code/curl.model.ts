import { type CodeRequest, joined, type Text } from './code-request.model.ts';

/** A quote inside the quotes of a shell: they end, it goes, and they start again. */
const QUOTE = String.raw`'\''`;

const quote = (text: string) => `'${text.replaceAll("'", QUOTE)}'`;

/** A text for a shell of Unix: plain between quotes, a secret as its variable. */
const write = (text: Text) =>
	text.length === 0
		? "''"
		: joined(text)
				.map((piece) =>
					typeof piece === 'string'
						? quote(piece)
						: ['"$', piece.secret, '"'].join(''),
				)
				.join('');

/** What a form of curl reads for itself in a text, between quotes of its own. */
const formQuoted = (text: string) =>
	`"${text.replaceAll(/["\\]/gu, (found) => ['\\', found].join(''))}"`;

const bodyLines = ({ body }: CodeRequest) => {
	if (body.kind === 'none') return [];
	if (body.kind === 'text') return [`--data-raw ${write(body.text)}`];
	if (body.kind === 'file')
		return [`--data-binary ${write(['@', ...body.path])}`];
	if (body.kind === 'form')
		return body.fields.map(({ name, value }) => {
			const [only = ''] = name;

			// curl encodes what is after the first `=`, and nothing before it
			return `--data-urlencode ${write([
				...(name.length === 1 && typeof only === 'string'
					? [encodeURIComponent(only).replaceAll('%20', '+')]
					: name),
				'=',
				...value,
			])}`;
		});

	return body.parts.map(({ fileName, isFile, name, type, value }) => {
		const isPlain = !isFile && fileName === '' && type === '';
		const details = [
			...(type === '' ? [] : [`;type=${type}`]),
			...(fileName === '' ? [] : [`;filename=${formQuoted(fileName)}`]),
		];

		if (isPlain) return `--form-string ${write([...name, '=', ...value])}`;
		if (isFile)
			return `-F ${write([
				...name,
				'=@"',
				...value.map((piece) =>
					typeof piece === 'string'
						? formQuoted(piece).slice(1, -1)
						: piece,
				),
				'"',
				...details,
			])}`;

		return `-F ${write([
			...name,
			'="',
			...value.map((piece) =>
				typeof piece === 'string'
					? formQuoted(piece).slice(1, -1)
					: piece,
			),
			'"',
			...details,
		])}`;
	});
};

/**
 * Writes a request as a command of curl, for a shell of Unix.
 *
 * @param request - the request
 *
 * @returns the command
 */
export const toCurlCommand = (request: CodeRequest) => {
	const { body, follow, headers, method, timeoutMs, url, user } = request;
	const hasType = headers.some(
		({ name }) => String(name[0]).toLowerCase() === 'content-type',
	);

	return [
		`curl ${method === 'HEAD' ? '--head' : ['-X', method].join(' ')} ${write(url)}`,
		// a `{` or a `[` of an address is a letter of it
		'--globoff',
		...(user ? [`-u ${write([...user.name, ':', ...user.password])}`] : []),
		...headers.map(({ name, value }) =>
			value.length === 0
				? // a header with nothing in it is one curl takes away
					`-H ${write([...name, ';'])}`
				: `-H ${write([...name, ': ', ...value])}`,
		),
		// curl says that a body is a form when nothing else is said of it
		...((body.kind === 'text' || body.kind === 'file') && !hasType
			? ["-H 'Content-Type:'"]
			: []),
		...bodyLines(request),
		...(follow ? ['--location'] : []),
		...(timeoutMs === null ? [] : [`--max-time ${timeoutMs / 1000}`]),
	]
		.join(' \\\n  ')
		.concat('\n');
};
