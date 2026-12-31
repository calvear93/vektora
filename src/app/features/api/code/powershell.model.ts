import {
	type CodeRequest,
	HIDDEN,
	type Text,
	writerOf,
} from './code-request.model.ts';

const CODES: Readonly<Partial<Record<string, string>>> = {
	'\u0000': '`0',
	'\n': '`n',
	'\r': '`r',
	'\t': '`t',
};

/** PowerShell takes the round quotes of a text for its own: they are escaped too. */
const quote = (text: string) =>
	`"${text
		.replaceAll(/["$`“”„]/gu, (found) => `\`${found}`)
		.replaceAll(
			HIDDEN,
			(letter) =>
				CODES[letter] ??
				`\`u{${(letter.codePointAt(0) ?? 0).toString(16)}}`,
		)}"`;

const plain = writerOf({ join: '+', quote, env: (name) => `$env:${name}` });

/** A line that starts with what joins two texts is another command: it goes before. */
const write = (text: Text, indent?: string) =>
	plain(text, indent).replaceAll(
		/\n(?<indent> *)\+ /gu,
		(_whole, space: string) => ` +\n${space}`,
	);

const inside = (text: Text) =>
	text.length > 1 ? `(${write(text)})` : write(text);

const bodyLines = ({ body }: CodeRequest) => {
	if (body.kind === 'none') return [];
	if (body.kind === 'text')
		return [
			`$body = ${write(body.text, '    ')}`,
			'$request.Body = [Text.Encoding]::UTF8.GetBytes($body)',
		];
	if (body.kind === 'file') return [`$request.InFile = ${write(body.path)}`];
	if (body.kind === 'form')
		return [
			'$request.Body = @(',
			...body.fields.map(
				({ name, value }) =>
					`    [uri]::EscapeDataString(${write(name)}) + "=" + [uri]::EscapeDataString(${write(value)})`,
			),
			') -join "&"',
			'$request.ContentType = "application/x-www-form-urlencoded"',
		];

	// several parts of a name are the list of its values
	const names = [...new Set(body.parts.map(({ name }) => write(name)))];

	return [
		'$request.Form = [ordered]@{',
		...names.map((name) => {
			const values = body.parts
				.filter((part) => write(part.name) === name)
				.map(({ isFile, value }) =>
					isFile
						? `(Get-Item -LiteralPath ${inside(value)})`
						: inside(value),
				);

			return `    (${name}) = ${values.join(', ')}`;
		}),
		'}',
	];
};

const isType = ({ name }: { name: Text }) =>
	name.length === 1 && String(name[0]).toLowerCase() === 'content-type';

/**
 * Writes a request with the `Invoke-WebRequest` of PowerShell 7.
 *
 * @param request - the request
 *
 * @returns the program
 */
export const toPowershell = (request: CodeRequest) => {
	const { follow, headers, method, timeoutMs, url, user } = request;
	const type = headers.find(isType);
	const others = headers.filter((header) => !isType(header));

	return [
		'$request = @{',
		`    Method = ${quote(method)}`,
		`    Uri = ${write(url)}`,
		...(follow ? [] : ['    MaximumRedirection = 0']),
		...(timeoutMs === null
			? []
			: [`    TimeoutSec = ${Math.ceil(timeoutMs / 1000)}`]),
		'    SkipHeaderValidation = $true',
		'    SkipHttpErrorCheck = $true',
		'}',
		...(type ? [`$request.ContentType = ${write(type.value)}`] : []),
		...(user || others.length > 0
			? [
					'$request.Headers = @{',
					...(user
						? [
								`    Authorization = "Basic " + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(${write([...user.name, ':', ...user.password])}))`,
							]
						: []),
					...others.map(
						({ name, value }) =>
							`    (${write(name)}) = ${write(value)}`,
					),
					'}',
				]
			: []),
		...bodyLines(request),
		'',
		`$response = Invoke-WebRequest @request${follow ? '' : ' -ErrorAction SilentlyContinue'}`,
		'',
		'$response.StatusCode',
		'$response.Content',
		'',
	].join('\n');
};
