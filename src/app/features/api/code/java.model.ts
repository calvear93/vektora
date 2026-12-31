import {
	type CodeRequest,
	headOf,
	HIDDEN,
	plainOf,
	unicodeEscape,
	writerOf,
} from './code-request.model.ts';

/** Java reads `\u000a` before anything else, as a line that ends: these go in octal. */
const quote = (text: string) =>
	`"${text
		.replaceAll('\\', '\\\\')
		.replaceAll('"', String.raw`\"`)
		.replaceAll('\n', String.raw`\n`)
		.replaceAll('\r', String.raw`\r`)
		.replaceAll('\t', String.raw`\t`)
		.replaceAll(HIDDEN, (letter) => {
			const code = letter.codePointAt(0) ?? 0;

			return code < 256
				? `\\${code.toString(8).padStart(3, '0')}`
				: unicodeEscape(letter);
		})}"`;

const write = writerOf({
	join: '+',
	quote,
	env: (name) => `System.getenv("${name}")`,
});

/** The headers `HttpClient` writes by itself and refuses to be given. */
const REFUSED = new Set(['expect', 'host', 'upgrade']);

const bodyLines = ({ body }: CodeRequest) => {
	if (body.kind === 'text')
		return {
			publisher: 'HttpRequest.BodyPublishers.ofString(body)',
			before: [
				'String body =',
				`        ${write(body.text, '        ')};`,
				'',
			],
		};
	if (body.kind === 'file')
		return {
			before: [],
			publisher: `HttpRequest.BodyPublishers.ofFile(Path.of(${write(body.path)}))`,
		};
	if (body.kind === 'form')
		return {
			publisher: 'HttpRequest.BodyPublishers.ofString(body)',
			before: [
				'String[][] fields = {',
				...body.fields.map(
					({ name, value }) =>
						`    { ${write(name)}, ${write(value)} },`,
				),
				'};',
				'String body = Arrays.stream(fields)',
				'    .map(field -> URLEncoder.encode(field[0], StandardCharsets.UTF_8)',
				'        + "=" + URLEncoder.encode(field[1], StandardCharsets.UTF_8))',
				'    .collect(Collectors.joining("&"));',
				'',
			],
		};
	if (body.kind === 'none')
		return {
			before: [],
			publisher: 'HttpRequest.BodyPublishers.noBody()',
		};

	return {
		publisher: 'HttpRequest.BodyPublishers.ofByteArray(body.toByteArray())',
		before: [
			'String boundary = "form-" + UUID.randomUUID();',
			'ByteArrayOutputStream body = new ByteArrayOutputStream();',
			'',
			...body.parts.flatMap((part) => [
				'body.write(("--" + boundary + "\\r\\n"',
				`    + ${write(headOf(part))}).getBytes(StandardCharsets.UTF_8));`,
				part.isFile
					? `body.write(Files.readAllBytes(Path.of(${write(part.value)})));`
					: `body.write((${write(part.value)}).getBytes(StandardCharsets.UTF_8));`,
				'body.write("\\r\\n".getBytes(StandardCharsets.UTF_8));',
			]),
			'body.write(("--" + boundary + "--\\r\\n").getBytes(StandardCharsets.UTF_8));',
			'',
		],
	};
};

/**
 * Writes a request with the `HttpClient` of Java, from its version 11.
 *
 * @param request - the request
 *
 * @returns the program
 */
export const toJava = (request: CodeRequest) => {
	const { body, follow, headers, method, timeoutMs, url, user } = request;
	const { before, publisher } = bodyLines(request);
	const calls = [
		...(timeoutMs === null
			? []
			: [`.timeout(Duration.ofMillis(${timeoutMs}))`]),
		...(user
			? [
					`.header("Authorization", "Basic " + Base64.getEncoder().encodeToString((${write([...user.name, ':', ...user.password])}).getBytes(StandardCharsets.UTF_8)))`,
				]
			: []),
		...headers
			.filter(({ name }) => !REFUSED.has(plainOf(name).toLowerCase()))
			.map(
				({ name, value }) => `.header(${write(name)}, ${write(value)})`,
			),
		...(body.kind === 'form'
			? ['.header("Content-Type", "application/x-www-form-urlencoded")']
			: []),
		...(body.kind === 'multipart'
			? [
					'.header("Content-Type", "multipart/form-data; boundary=" + boundary)',
				]
			: []),
		`.method(${quote(method)}, ${publisher})`,
		'.build();',
	];
	const lines = [
		'HttpClient client = HttpClient.newBuilder()',
		// it asks a plain server to change to HTTP/2, and some never answer to that
		...(String(url[0]).startsWith('http://')
			? ['    .version(HttpClient.Version.HTTP_1_1)']
			: []),
		`    .followRedirects(HttpClient.Redirect.${follow ? 'NORMAL' : 'NEVER'})`,
		'    .build();',
		'',
		...before,
		`HttpRequest request = HttpRequest.newBuilder(URI.create(${write(url)}))`,
		...calls.map((call) => `    ${call}`),
		'HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());',
		'',
		'System.out.println(response.statusCode());',
		'System.out.println(response.body());',
	];

	return [
		'import java.io.*;',
		'import java.net.*;',
		'import java.net.http.*;',
		'import java.nio.charset.StandardCharsets;',
		'import java.nio.file.*;',
		'import java.time.Duration;',
		'import java.util.*;',
		'import java.util.stream.Collectors;',
		'',
		'public class Main {',
		'    public static void main(String[] args) throws Exception {',
		...lines.map((line) => (line === '' ? '' : `        ${line}`)),
		'    }',
		'}',
		'',
	].join('\n');
};
