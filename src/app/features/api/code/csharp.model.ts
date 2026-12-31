import {
	type CodeRequest,
	plainOf,
	quoteAsJson,
	writerOf,
} from './code-request.model.ts';

const write = writerOf({
	join: '+',
	quote: quoteAsJson,
	env: (name) => `Environment.GetEnvironmentVariable("${name}")`,
});

/** The headers that .NET keeps with the body, and not with the request. */
const OF_BODY =
	/^(?:allow|content-(?:disposition|encoding|language|location|md5|range)|expires|last-modified)$/iu;

const contentLines = ({ body }: CodeRequest) => {
	if (body.kind === 'text')
		return [
			'request.Content = new ByteArrayContent(Encoding.UTF8.GetBytes(',
			`    ${write(body.text, '        ')}));`,
		];
	if (body.kind === 'file')
		return [
			`request.Content = new ByteArrayContent(File.ReadAllBytes(${write(body.path)}));`,
		];
	if (body.kind === 'form')
		return [
			'request.Content = new FormUrlEncodedContent(new List<KeyValuePair<string, string>>',
			'{',
			...body.fields.map(
				({ name, value }) =>
					`    new(${write(name)}, ${write(value)}),`,
			),
			'});',
		];
	if (body.kind === 'none') return [];

	return [
		'var form = new MultipartFormDataContent();',
		'',
		...body.parts.flatMap(
			({ fileName, isFile, name, type, value }, index) => {
				const part = `part${index + 1}`;
				const called =
					fileName === '' ? '' : `, ${quoteAsJson(fileName)}`;

				return [
					isFile
						? `var ${part} = new ByteArrayContent(File.ReadAllBytes(${write(value)}));`
						: `var ${part} = new ByteArrayContent(Encoding.UTF8.GetBytes(${write(value)}));`,
					...(type === ''
						? []
						: [
								`${part}.Headers.TryAddWithoutValidation("Content-Type", ${quoteAsJson(type)});`,
							]),
					`form.Add(${part}, ${write(name)}${called});`,
				];
			},
		),
		'',
		'request.Content = form;',
	];
};

/**
 * Writes a request with the `HttpClient` of .NET.
 *
 * @param request - the request
 *
 * @returns the program
 */
export const toCsharp = (request: CodeRequest) => {
	const { body, follow, headers, method, timeoutMs, url, user } = request;

	return [
		'using System;',
		'using System.Collections.Generic;',
		'using System.IO;',
		'using System.Net.Http;',
		'using System.Text;',
		'',
		follow
			? 'using var client = new HttpClient();'
			: 'using var client = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false });',
		...(timeoutMs === null
			? []
			: [`client.Timeout = TimeSpan.FromMilliseconds(${timeoutMs});`]),
		`using var request = new HttpRequestMessage(new HttpMethod(${quoteAsJson(method)}), ${write(url)});`,
		'',
		...contentLines(request),
		...(user
			? [
					`request.Headers.TryAddWithoutValidation("Authorization", "Basic " + Convert.ToBase64String(Encoding.UTF8.GetBytes(${write([...user.name, ':', ...user.password])})));`,
				]
			: []),
		...headers.flatMap(({ name, value }) => {
			const plain = plainOf(name);
			const isType = plain.toLowerCase() === 'content-type';

			// with no body there is nothing they could be of
			if ((isType || OF_BODY.test(plain)) && body.kind === 'none')
				return [];

			return [
				`request.${isType || OF_BODY.test(plain) ? 'Content.' : ''}Headers.TryAddWithoutValidation(${write(name)}, ${write(value)});`,
			];
		}),
		'',
		'using var response = await client.SendAsync(request);',
		'',
		'Console.WriteLine((int)response.StatusCode);',
		'Console.WriteLine(await response.Content.ReadAsStringAsync());',
		'',
	]
		.join('\n')
		.replaceAll(/\n{3,}/gu, '\n\n');
};
