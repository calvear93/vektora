import {
	type CodeRequest,
	headOf,
	HIDDEN,
	type Text,
	writerOf,
} from './code-request.model.ts';

/** Between double quotes PHP reads `$name` and `{$`: a `$` never goes plain. */
const quote = (text: string) =>
	`"${text
		.replaceAll(/["$\\]/gu, (found) => `\\${found}`)
		.replaceAll('\n', String.raw`\n`)
		.replaceAll('\r', String.raw`\r`)
		.replaceAll('\t', String.raw`\t`)
		.replaceAll(
			HIDDEN,
			(letter) =>
				String.raw`\u{${(letter.codePointAt(0) ?? 0).toString(16)}}`,
		)}"`;

const write = writerOf({
	join: '.',
	quote,
	env: (name) => `getenv("${name}")`,
});

const encoded = (text: Text) =>
	text.length === 0 ? '""' : `urlencode(${write(text)})`;

const bodyLines = ({ body }: CodeRequest) => {
	if (body.kind === 'none') return [];
	if (body.kind === 'text')
		return [`CURLOPT_POSTFIELDS => ${write(body.text, '        ')},`];
	if (body.kind === 'file')
		return [
			`CURLOPT_POSTFIELDS => file_get_contents(${write(body.path)}),`,
		];
	if (body.kind === 'form')
		return [
			'CURLOPT_POSTFIELDS => implode("&", [',
			...body.fields.map(
				({ name, value }) =>
					`    ${encoded(name)} . "=" . ${encoded(value)},`,
			),
			']),',
		];

	return ['CURLOPT_POSTFIELDS => $body,'];
};

/** A form with files is written part by part: an array has no two fields of a name. */
const partLines = ({ body }: CodeRequest) =>
	body.kind === 'multipart'
		? [
				'$boundary = "form-" . bin2hex(random_bytes(12));',
				'$body = "";',
				...body.parts.flatMap((part) => {
					const value = part.isFile
						? `file_get_contents(${write(part.value)})`
						: write(part.value);

					return [
						String.raw`$body .= "--$boundary\r\n" . ${write(headOf(part))};`,
						String.raw`$body .= ${value} . "\r\n";`,
					];
				}),
				String.raw`$body .= "--$boundary--\r\n";`,
				'',
			]
		: [];

/**
 * Writes a request with the cURL of PHP.
 *
 * @param request - the request
 *
 * @returns the program
 */
export const toPhp = (request: CodeRequest) => {
	const { body, follow, headers, method, timeoutMs, url, user } = request;
	const written = [
		...headers.map(({ name, value }) => write([...name, ': ', ...value])),
		...(body.kind === 'form'
			? ['"Content-Type: application/x-www-form-urlencoded"']
			: []),
		...(body.kind === 'multipart'
			? ['"Content-Type: multipart/form-data; boundary=$boundary"']
			: []),
	];

	return [
		'<?php',
		'',
		...partLines(request),
		`$curl = curl_init(${write(url)});`,
		'',
		'curl_setopt_array($curl, [',
		...[
			`CURLOPT_CUSTOMREQUEST => ${quote(method)},`,
			...(method === 'HEAD' ? ['CURLOPT_NOBODY => true,'] : []),
			...(written.length > 0
				? [
						'CURLOPT_HTTPHEADER => [',
						...written.map((header) => `    ${header},`),
						'],',
					]
				: []),
			...(user
				? [
						'CURLOPT_HTTPAUTH => CURLAUTH_BASIC,',
						`CURLOPT_USERPWD => ${write([...user.name, ':', ...user.password])},`,
					]
				: []),
			...bodyLines(request),
			...(follow ? ['CURLOPT_FOLLOWLOCATION => true,'] : []),
			...(timeoutMs === null
				? []
				: [`CURLOPT_TIMEOUT_MS => ${timeoutMs},`]),
			'CURLOPT_RETURNTRANSFER => true,',
		].map((line) => `    ${line}`),
		']);',
		'',
		'$answer = curl_exec($curl);',
		'',
		'if ($answer === false) {',
		'    throw new RuntimeException(curl_error($curl));',
		'}',
		'',
		String.raw`echo curl_getinfo($curl, CURLINFO_RESPONSE_CODE), "\n", $answer, "\n";`,
		'',
	].join('\n');
};
