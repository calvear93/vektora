import {
	type CodeRequest,
	headOf,
	plainOf,
	type Text,
	writerOf,
} from './code-request.model.ts';

/** A quote is written twice, and what has no letter by its number. */
const quote = (text: string) => {
	const parts = text
		.split(/(?<codes>[\p{Cc}\u2028\u2029]+)/u)
		.map((part, index) =>
			index % 2 === 1
				? `$Char(${[...part].map((letter) => letter.codePointAt(0)).join(',')})`
				: part === ''
					? ''
					: `"${part.replaceAll('"', '""')}"`,
		)
		.filter((part) => part !== '');

	return parts.length > 0 ? parts.join('_') : '""';
};

const plain = writerOf({
	join: '_',
	quote,
	env: (name) => `$System.Util.GetEnviron("${name}")`,
});

const write = (text: Text) => plain(text).replaceAll(' _ ', '_');

/** Whether a text has letters past one byte, or may have them. */
const isWide = (text: Text) =>
	text.some((piece) => typeof piece !== 'string' || /\P{ASCII}/u.test(piece));

/** A text as the bytes that are sent. */
const bytes = (text: Text) =>
	isWide(text) ? `$ZConvert(${write(text)},"O","UTF8")` : write(text);

/** The lines of a text, each with the secrets in it. */
const linesOf = (text: Text) => {
	const lines: Text[] = [];
	let line: Array<Text[number]> = [];

	for (const piece of text) {
		if (typeof piece !== 'string') {
			line.push(piece);

			continue;
		}

		for (const part of piece.split(/(?<=\n)/u)) {
			line.push(part);

			if (part.endsWith('\n')) {
				lines.push(line);
				line = [];
			}
		}
	}

	if (line.length > 0) lines.push(line);

	return lines;
};

const send = (written: string) => `Do request.EntityBody.Write(${written})`;

/** What a file holds, a piece at a time: a text of IRIS has an end. */
const sendFile = (path: Text) => [
	'Set file = ##class(%Stream.FileBinary).%New()',
	`Do file.LinkToFile(${write(path)})`,
	"While 'file.AtEnd {",
	`    ${send('file.Read(32000)')}`,
	'}',
];

const bodyLines = ({ body }: CodeRequest) => {
	if (body.kind === 'none') return [];
	if (body.kind === 'text')
		return linesOf(body.text).map((line) => send(bytes(line)));
	if (body.kind === 'file') return sendFile(body.path);
	if (body.kind === 'form')
		return [
			...body.fields.map(({ name, value }, index) => {
				const before = index === 0 ? '' : '"&"_';

				return send(
					`${before}$ZConvert(${bytes(name)},"O","URL")_"="_$ZConvert(${bytes(value)},"O","URL")`,
				);
			}),
			'Set request.ContentType = "application/x-www-form-urlencoded"',
		];

	return [
		'Set boundary = "form-"_$System.Util.CreateGUID()',
		'Set line = $Char(13,10)',
		...body.parts.flatMap((part) => [
			send('"--"_boundary_line'),
			...linesOf(headOf(part)).map((line) => send(bytes(line))),
			...(part.isFile
				? sendFile(part.value)
				: linesOf(part.value).map((line) => send(bytes(line)))),
			send('line'),
		]),
		send('"--"_boundary_"--"_line'),
		'Set request.ContentType = "multipart/form-data; boundary="_boundary',
	];
};

/** What is left of a text after some letters of its first piece. */
const piecesAfter = (text: Text, count: number): Text => {
	const [first = '', ...others] = text;

	return typeof first === 'string'
		? [first.slice(count), ...others].filter((one) => one !== '')
		: text;
};

/** Where the address of a request starts: its scheme, its host and its port. */
const ORIGIN =
	/^(?<scheme>https?):\/\/(?:[^#/?@]*@)?(?<host>[^#/:?]+)(?::(?<port>\d+))?/iu;

/** Where a request goes, in the parts `%Net.HttpRequest` takes. */
const targetOf = (url: Text) => {
	const [first = ''] = url;
	const origin = typeof first === 'string' ? ORIGIN.exec(first) : null;
	const found = origin?.groups;

	// an address with no known place is left for who uses it, with its name in it
	if (!found) {
		const whole = plainOf(url);
		const place = /^(?:https?:\/\/)?(?<host>\{\{[^{}]*\}\}|[^#/?]*)/iu.exec(
			whole,
		);

		return {
			host: place?.groups?.host ?? '',
			isSecure: !/^http:/iu.test(whole),
			path: piecesAfter(url, place?.[0].length ?? 0),
			port: undefined,
		};
	}

	return {
		host: found.host ?? '',
		isSecure: found.scheme?.toLowerCase() === 'https',
		path: piecesAfter(url, origin?.[0].length ?? 0),
		port: found.port,
	};
};

const isType = ({ name }: { name: Text }) =>
	plainOf(name).toLowerCase() === 'content-type';

/**
 * Writes a request with the `%Net.HttpRequest` of InterSystems IRIS.
 *
 * @param request - the request
 *
 * @returns the program
 */
export const toObjectscript = (request: CodeRequest) => {
	const { body, follow, headers, method, timeoutMs, url, user } = request;
	const { host, isSecure, path, port } = targetOf(url);
	const [start] = path;
	const type = headers.find(isType);
	const location =
		typeof start === 'string' && start.startsWith('/')
			? path
			: ['/', ...path];

	return [
		'Set request = ##class(%Net.HttpRequest).%New()',
		`Set request.Server = ${quote(host)}`,
		...(port === undefined ? [] : [`Set request.Port = ${Number(port)}`]),
		...(isSecure
			? [
					'Set request.Https = 1',
					'// a TLS configuration of this system: Management Portal, Security',
					'Set request.SSLConfiguration = "YOUR_TLS_CONFIGURATION"',
				]
			: []),
		`Set request.FollowRedirect = ${Number(follow)}`,
		...(timeoutMs === null
			? []
			: [`Set request.Timeout = ${Math.ceil(timeoutMs / 1000)}`]),
		...(user
			? [
					`Do request.SetHeader("Authorization", "Basic "_$System.Encryption.Base64Encode(${bytes([...user.name, ':', ...user.password])}, 1))`,
				]
			: []),
		...headers
			.filter((header) => !isType(header))
			.map(
				({ name, value }) =>
					`Do request.SetHeader(${write(name)}, ${bytes(value)})`,
			),
		...bodyLines(request),
		...(type && body.kind !== 'none'
			? [`Set request.ContentType = ${write(type.value)}`]
			: []),
		// what was written is bytes already
		...(body.kind === 'none' ? [] : ['Set request.WriteRawMode = 1']),
		'',
		`Set status = request.Send(${quote(method)}, ${write(location)})`,
		'',
		'If $System.Status.IsError(status) {',
		'    Do $System.Status.DisplayError(status)',
		'} Else {',
		'    Write request.HttpResponse.StatusCode, !',
		'    If $IsObject(request.HttpResponse.Data) {',
		'        Do request.HttpResponse.Data.OutputToDevice()',
		'    } Else {',
		'        Write request.HttpResponse.Data, !',
		'    }',
		'}',
		'',
	].join('\n');
};
