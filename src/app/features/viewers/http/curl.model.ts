/** A request with nothing of a file: what a `curl` or a collection gives. */
export interface PlainRequest {
	body: string | null;
	headers: Array<[name: string, value: string]>;
	method: string;
	url: string;
}

/** The words of a command of a shell: quotes, escapes and lines that go on. */
const wordsOf = (command: string) => {
	const words: string[] = [];
	const text = command
		.replaceAll('\r\n', '\n')
		// the lines that go on: of bash, of cmd and of PowerShell
		.replaceAll(/[\\^`]\n/gu, ' ');
	let word: string | null = null;
	let quote = '';

	for (let index = 0; index < text.length; index += 1) {
		const letter = text[index] ?? '';

		if (quote === '' && /\s/u.test(letter)) {
			if (word !== null) words.push(word);
			word = null;
		} else if (quote === '' && letter === '$' && text[index + 1] === "'") {
			// `$'…'`, as the browsers copy a body with lines in it
			quote = '$';
			word ??= '';
			index += 1;
		} else if (quote === '' && (letter === '"' || letter === "'")) {
			quote = letter;
			word ??= '';
		} else if (letter === (quote === '$' ? "'" : quote) && quote !== '') {
			quote = '';
		} else if (letter === '\\' && quote !== "'") {
			const next = text[index + 1] ?? '';

			index += 1;

			if (quote === '$')
				word = `${word ?? ''}${({ n: '\n', r: '\r', t: '\t' } as Record<string, string>)[next] ?? next}`;
			else if (quote === '"' && !['"', '$', '\\', '`'].includes(next))
				word = `${word ?? ''}\\${next}`;
			else word = `${word ?? ''}${next}`;
		} else word = `${word ?? ''}${letter}`;
	}

	if (word !== null) words.push(word);

	return words;
};

/** The options of curl that take a word after them and say nothing kept here. */
const SKIPPED = new Set([
	'--cacert',
	'--cert',
	'--connect-timeout',
	'--key',
	'--max-time',
	'--output',
	'--proxy',
	'--retry',
	'--write-out',
	'-E',
	'-m',
	'-o',
	'-w',
	'-x',
]);

const SHORT: Readonly<Partial<Record<string, string>>> = {
	A: '--user-agent',
	b: '--cookie',
	d: '--data',
	e: '--referer',
	F: '--form',
	H: '--header',
	I: '--head',
	u: '--user',
	X: '--request',
};

const DATA = new Set([
	'--data',
	'--data-ascii',
	'--data-binary',
	'--data-raw',
	'--data-urlencode',
	'--json',
]);

const BOUNDARY = 'vektora-form';

const formPart = (field: string) => {
	const cut = field.indexOf('=');
	const name = field.slice(0, cut);
	const value = field.slice(cut + 1);
	const path = value.startsWith('@')
		? (value.slice(1).split(';')[0] ?? '')
		: null;

	const file =
		path === null ? '' : `; filename="${path.split(/[/\\]/u).at(-1)}"`;

	return [
		`--${BOUNDARY}`,
		`Content-Disposition: form-data; name="${name}"${file}`,
		'',
		path === null ? value : `< ${path}`,
	].join('\n');
};

/**
 * Reads a `curl` command.
 *
 * @param command - what was pasted
 *
 * @returns the request it makes; nothing when it is no `curl`
 */
export const fromCurl = (command: string): PlainRequest | null => {
	if (!/^\s*(?:\$\s+)?curl(?:\.exe)?\s/iu.test(command)) return null;

	const words = wordsOf(command.replace(/^\s*(?:\$\s+)?/u, '')).slice(1);
	const request: PlainRequest = {
		body: null,
		headers: [],
		method: '',
		url: '',
	};
	const data: string[] = [];
	const form: string[] = [];
	let isGet = false;

	const has = (name: string) =>
		request.headers.some(
			([other]) => other.toLowerCase() === name.toLowerCase(),
		);

	for (let index = 0; index < words.length; index += 1) {
		let word = words[index] ?? '';
		let given: string | undefined;
		const short = /^-(?<letter>[A-Za-z])(?<rest>.+)?$/su.exec(word)?.groups;
		const long = SHORT[short?.letter ?? ''];

		if (long) {
			word = long;
			given = short?.rest;
		} else if (word.startsWith('--') && word.includes('=')) {
			given = word.slice(word.indexOf('=') + 1);
			word = word.slice(0, word.indexOf('='));
		}

		const take = () => {
			if (given !== undefined) return given;

			index += 1;

			return words[index] ?? '';
		};

		if (DATA.has(word)) {
			const value = take();

			data.push(
				value.startsWith('@') && word !== '--data-raw'
					? `< ${value.slice(1)}`
					: value,
			);
			if (word === '--json') {
				request.headers.push(['Content-Type', 'application/json']);
				request.headers.push(['Accept', 'application/json']);
			}
		} else if (word === '--header') {
			const header = take();
			const cut = header.indexOf(':');

			if (cut > 0)
				request.headers.push([
					header.slice(0, cut).trim(),
					header.slice(cut + 1).trim(),
				]);
		} else if (word === '--request') request.method = take().toUpperCase();
		else if (word === '--form' || word === '--form-string')
			form.push(take());
		else if (word === '--user')
			request.headers.push(['Authorization', `Basic ${take()}`]);
		else if (word === '--cookie') request.headers.push(['Cookie', take()]);
		else if (word === '--user-agent')
			request.headers.push(['User-Agent', take()]);
		else if (word === '--referer')
			request.headers.push(['Referer', take()]);
		else if (word === '--url') request.url = take();
		else if (word === '--head') request.method ||= 'HEAD';
		else if (word === '--get' || word === '-G') isGet = true;
		else if (SKIPPED.has(word)) take();
		else if (!word.startsWith('-')) request.url ||= word;
	}

	if (request.url === '') return null;
	if (!/^(?:[a-z]+:\/\/|\{\{)/iu.test(request.url))
		request.url = `http://${request.url}`;

	if (form.length > 0) {
		request.body = [...form.map(formPart), `--${BOUNDARY}--`].join('\n');
		request.headers = request.headers.filter(
			([name]) => name.toLowerCase() !== 'content-type',
		);
		request.headers.push([
			'Content-Type',
			`multipart/form-data; boundary=${BOUNDARY}`,
		]);
	} else if (data.length > 0 && isGet) {
		request.url += `${request.url.includes('?') ? '&' : '?'}${data.join('&')}`;
	} else if (data.length > 0) {
		request.body = data.join('&');
		if (!has('content-type'))
			request.headers.push([
				'Content-Type',
				'application/x-www-form-urlencoded',
			]);
	}

	request.method ||= request.body === null ? 'GET' : 'POST';

	return request;
};

/** A quote inside the quotes of a shell: they end, it goes, and they start again. */
const QUOTE = String.raw`'\''`;

const quote = (text: string) => `'${text.replaceAll("'", QUOTE)}'`;

/**
 * Writes a request as a `curl` command. Its variables are in; a secret goes by its
 * name, for who runs it to put it in.
 *
 * @param request - the request
 * @param variables - what each `{{name}}` stands for
 *
 * @returns the command
 */
export const toCurl = (
	{ body, headers, method, url }: PlainRequest,
	variables: Readonly<Partial<Record<string, string>>>,
) => {
	const fill = (text: string) => {
		let filled = text;

		// a variable may stand for another, or for a secret
		for (let depth = 0; depth < 5; depth += 1)
			filled = filled.replaceAll(
				/\{\{\s*(?<name>[\w\-.]+)\s*\}\}/gu,
				(whole: string, name: string) => variables[name] ?? whole,
			);

		return filled;
	};
	const basic = headers.find(
		([name, value]) =>
			name.toLowerCase() === 'authorization' &&
			/^basic\s+\S*[\s:{]/iu.test(value),
	);
	const isFile = body !== null && /^<\s+\S[^\n]*$/u.test(body);

	return [
		`curl -X ${method} ${quote(fill(url))}`,
		...(basic
			? [`-u ${quote(fill(basic[1].replace(/^basic\s+/iu, '')))}`]
			: []),
		...headers
			.filter((header) => header !== basic)
			.map(([name, value]) => `${name}: ${fill(value)}`)
			.map((header) => `-H ${quote(header)}`),
		...(body === null
			? []
			: [
					isFile
						? `--data-binary ${quote(body.replace(/^<\s+/u, '@'))}`
						: `--data-raw ${quote(fill(body))}`,
				]),
	].join(' \\\n  ');
};
