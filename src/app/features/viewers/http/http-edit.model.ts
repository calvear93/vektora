import {
	type DirectiveWord,
	type HttpAuth,
	type HttpEntry,
	type HttpSave,
	linesOf,
	oneLine,
	parseHttpFile,
} from './http.model.ts';

/*
 * Changes to a request of a `.http` file, each on the lines it is about: comments, order
 * and what is not understood stay as the person wrote them. Every change reads the text
 * anew and gives the whole text back.
 */

const edit = (
	text: string,
	index: number,
	change: (lines: string[], entry: HttpEntry) => void,
) => {
	const entry = parseHttpFile(text).requests[index];

	if (!entry) return text;

	const lines = linesOf(text);

	change(lines, entry);

	return lines.join(text.includes('\r\n') ? '\r\n' : '\n');
};

/**
 * A name others can write (`# @depends name`) out of a title, that no other has.
 *
 * @param title - the title
 * @param taken - the names there are
 *
 * @returns the name
 */
export const slugFor = (title: string, taken: readonly string[]) => {
	const base =
		title
			.normalize('NFD')
			.replaceAll(/\p{M}/gu, '')
			.toLowerCase()
			.split(/[^0-9a-z]+/u)
			.filter(Boolean)
			.slice(0, 5)
			.join('-') || 'request';
	let name = base;

	for (let count = 2; taken.includes(name); count += 1)
		name = `${base}-${count}`;

	return name;
};

/**
 * Changes the method or the address of a request.
 *
 * @param text - the file
 * @param index - the place of the request in it
 * @param change - what changes
 * @param change.method - its method
 * @param change.url - its address
 *
 * @returns the file
 */
export const setTarget = (
	text: string,
	index: number,
	change: { method?: string; url?: string },
) =>
	edit(text, index, (lines, { line, method, url }) => {
		const version = /\s(?<version>http\/[\d.]+)\s*$/iu.exec(
			lines[line - 1] ?? '',
		)?.groups?.version;

		lines[line - 1] = [
			change.method ?? method,
			oneLine(change.url ?? url).trim(),
			version,
		]
			.filter(Boolean)
			.join(' ');
	});

/** A header, as the table of a request gives it. */
export interface HeaderChange {
	isOff: boolean;
	name: string;
	value: string;
}

const headerLine = ({ isOff, name, value }: HeaderChange) =>
	`${isOff ? '# ' : ''}${oneLine(name).replaceAll(':', '').trim()}: ${oneLine(value).trim()}`.trimEnd();

/**
 * Changes a header of a request, adds one after the others, or takes one away.
 *
 * @param text - the file
 * @param index - the place of the request in it
 * @param at - the place of the header; past the last one to add it
 * @param header - the header; nothing to take it away
 *
 * @returns the file
 */
export const setHeader = (
	text: string,
	index: number,
	at: number,
	header: HeaderChange | null,
) =>
	edit(text, index, (lines, { headers, line, place }) => {
		const held = headers[at];

		if (held && header) lines[held.line] = headerLine(header);
		else if (held) lines.splice(held.line, 1);
		else if (header)
			lines.splice(
				Math.min((headers.at(-1)?.line ?? line - 1) + 1, place.gap),
				0,
				headerLine(header),
			);
	});

/**
 * Gives a header of a request a value, whether it had it or not; takes it away with none.
 *
 * @param text - the file
 * @param index - the place of the request in it
 * @param name - the name of the header
 * @param value - its value; nothing to take it away
 *
 * @returns the file
 */
export const putHeader = (
	text: string,
	index: number,
	name: string,
	value: string | null,
) => {
	const headers = parseHttpFile(text).requests[index]?.headers ?? [];
	const at = headers.findIndex(
		(header) =>
			!header.isOff && header.name.toLowerCase() === name.toLowerCase(),
	);

	if (at === -1 && value === null) return text;

	return setHeader(
		text,
		index,
		at === -1 ? headers.length : at,
		value === null
			? null
			: { isOff: false, name: headers[at]?.name ?? name, value },
	);
};

/** A parameter of an address. One that is off is written as a comment. */
export interface Param {
	isOff: boolean;
	name: string;
	value: string;
}

// what would end a value of an address, or be read as something else in it
const SPECIAL: Readonly<Record<string, string>> = {
	' ': '%20',
	'#': '%23',
	'&': '%26',
};
const PLAIN = new Map(
	Object.entries(SPECIAL).map(([letter, code]) => [code, letter]),
);

/** Writes what cannot be plain in an address, leaving what is between braces alone. */
const encode = (text: string) =>
	text
		.split(/(?<name>\{\{[^{}]*\}\})/u)
		.map((part) =>
			part.startsWith('{{')
				? part
				: part.replaceAll(/[ #&]/gu, (letter) => SPECIAL[letter] ?? ''),
		)
		.join('');

const decode = (text: string) =>
	text.replaceAll(/%2[036]/gu, (code) => PLAIN.get(code) ?? code);

const readParam = (text: string, isOff: boolean): Param => {
	const cut = text.indexOf('=');

	return {
		isOff,
		name: decode(cut === -1 ? text : text.slice(0, cut)),
		value: cut === -1 ? '' : decode(text.slice(cut + 1)),
	};
};

const writeParam = ({ name, value }: Param) =>
	`${encode(oneLine(name)).replaceAll('=', '%3D')}=${encode(oneLine(value))}`;

const splitUrl = (url: string) => {
	const [address = '', ...rest] = url.split('#');
	const cut = address.indexOf('?');

	return {
		base: cut === -1 ? address : address.slice(0, cut),
		hash: rest.length > 0 ? `#${rest.join('#')}` : '',
		query: cut === -1 ? null : address.slice(cut + 1),
	};
};

/**
 * The parameters of the address of a request: the ones that are sent, then the ones
 * that are off.
 *
 * @param entry - the request
 *
 * @returns its parameters
 */
export const paramsOf = ({
	offParams,
	url,
}: Pick<HttpEntry, 'offParams' | 'url'>): Param[] => {
	const { query } = splitUrl(url);

	return [
		...(query ? query.split('&') : []).map((part) =>
			readParam(part, false),
		),
		...offParams.map(({ text }) => readParam(text, true)),
	];
};

/**
 * Gives a request the parameters of its address.
 *
 * @param text - the file
 * @param index - the place of the request in it
 * @param params - its parameters
 *
 * @returns the file
 */
export const setParams = (
	text: string,
	index: number,
	params: readonly Param[],
) => {
	const url = parseHttpFile(text).requests[index]?.url ?? '';
	const { base, hash } = splitUrl(url);
	const query = params
		.filter(({ isOff }) => !isOff)
		.map(writeParam)
		.join('&');
	const off = params
		.filter(({ isOff }) => isOff)
		.map((param) => `# ?${writeParam(param)}`);
	const next = setTarget(text, index, {
		url: [base, ...(query === '' ? [] : ['?', query]), hash].join(''),
	});

	return edit(next, index, (lines, { line, offParams }) => {
		for (const { line: at } of offParams.toReversed()) lines.splice(at, 1);

		lines.splice(line, 0, ...off);
	});
};

/**
 * Writes the body of a request, or takes it away.
 *
 * @param text - the file
 * @param index - the place of the request in it
 * @param body - the body; nothing for none
 *
 * @returns the file
 */
export const setBody = (text: string, index: number, body: string | null) =>
	edit(text, index, (lines, { place }) => {
		const written = body?.trim() ? linesOf(body) : [];
		const [first] = place.body;

		if (first !== undefined) {
			for (const line of place.body.toReversed()) lines.splice(line, 1);
			lines.splice(first, 0, ...written);
		} else if (written.length > 0) {
			const at = place.gap + Number(place.hasGap);
			const next = lines[at];

			lines.splice(
				at,
				0,
				...(place.hasGap ? [] : ['']),
				...written,
				// what comes after is not of the body
				...(next === '' ? [] : ['']),
			);
		}
	});

/**
 * Says where the answers of a request that are kept as examples are. They are written
 * at its end, where nothing of them is sent.
 *
 * @param text - the file
 * @param index - the place of the request in it
 * @param paths - their paths, from the folder of the file
 *
 * @returns the file
 */
export const setExamples = (
	text: string,
	index: number,
	paths: readonly string[],
) =>
	edit(text, index, (lines, { examples = [], place }) => {
		for (const { line } of examples.toReversed()) lines.splice(line, 1);

		let at = place.to - examples.length;

		while (at > 0 && lines[at - 1]?.trim() === '') at -= 1;

		if (paths.length > 0)
			lines.splice(
				at,
				0,
				// its headers end in an empty line, and so does its body
				'',
				...paths.map((path) => `<> ${oneLine(path)}`),
			);
	});

/**
 * Writes the script of a request, or takes it away.
 *
 * @param text - the file
 * @param index - the place of the request in it
 * @param side - whether it goes before it is sent or after its answer
 * @param script - the script; empty for none
 *
 * @returns the file
 */
export const setScript = (
	text: string,
	index: number,
	side: 'after' | 'before',
	script: string,
) =>
	edit(text, index, (lines, { line, place }) => {
		const mark = side === 'after' ? '>' : '<';
		const written =
			script.trim() === ''
				? []
				: [`${mark} {%`, ...linesOf(script), '%}'];
		const [first] = place[side];

		for (const [from, to] of place[side].toReversed())
			lines.splice(from, to - from);

		if (first) {
			lines.splice(first[0], 0, ...written);

			return;
		}

		if (written.length === 0) return;

		if (side === 'before') {
			lines.splice(line - 1, 0, ...written);

			return;
		}

		let end = place.to;

		while (end > line && (lines[end - 1] ?? '').trim() === '') end -= 1;

		lines.splice(end, 0, '', ...written);
	});

/** Writes all the lines of a kind that say something of a request. */
const setDirective = (
	text: string,
	index: number,
	word: DirectiveWord,
	values: readonly string[],
) =>
	edit(text, index, (lines, { line, place }) => {
		const held = place.directives.filter((one) => one.word === word);
		const others = place.directives.filter(
			(one) => one.word !== word && one.line < line - 1,
		);
		const written = values.map((value) =>
			`# @${word} ${oneLine(value)}`.trimEnd(),
		);
		// with the others, before the script and the method
		const at =
			held[0]?.line ??
			(others.at(-1)?.line === undefined
				? Math.min(line - 1, place.before[0]?.[0] ?? line - 1)
				: (others.at(-1)?.line ?? 0) + 1);

		for (const one of held.toReversed()) lines.splice(one.line, 1);

		lines.splice(at, 0, ...written);
	});

/**
 * Says what a request keeps of its answer.
 *
 * @param text - the file
 * @param index - the place of the request in it
 * @param saves - what it keeps
 *
 * @returns the file
 */
export const setSaves = (
	text: string,
	index: number,
	saves: readonly HttpSave[],
) =>
	setDirective(
		text,
		index,
		'save',
		saves.map(({ hosts, isSecret, name, path }) =>
			[
				`${name.trim()} = ${path.trim()}`,
				...(isSecret ? ['secret', ...hosts] : []),
			].join(' '),
		),
	);

/**
 * Says how long a request may take, and whether it follows where it is redirected.
 *
 * @param text - the file
 * @param index - the place of the request in it
 * @param options - what changes
 * @param options.follow - whether it follows
 * @param options.timeoutMs - the longest it may take; nothing for the usual
 *
 * @returns the file
 */
export const setOptions = (
	text: string,
	index: number,
	options: { follow?: boolean; timeoutMs?: number | null },
) => {
	let next = text;

	if (options.follow !== undefined)
		next = setDirective(next, index, 'follow', options.follow ? [''] : []);
	if (options.timeoutMs !== undefined)
		next = setDirective(
			next,
			index,
			'timeout',
			options.timeoutMs === null ? [] : [String(options.timeoutMs)],
		);

	return next;
};

/**
 * Writes who a request says it is, as it follows `# @auth`.
 *
 * @param auth - who it says it is
 *
 * @returns the text
 */
export const writeAuth = (auth: HttpAuth) => {
	switch (auth.kind) {
		case 'aws':
			return [
				'aws',
				auth.accessKey,
				auth.secretKey,
				`region=${auth.region}`,
				`service=${auth.service}`,
				...(auth.session ? [`session=${auth.session}`] : []),
			].join(' ');
		case 'basic':
		case 'digest':
			return `${auth.kind} ${auth.user} ${auth.password}`.trimEnd();
		case 'bearer':
			return `bearer ${auth.token}`;
		case 'none':
			return 'none';
		case 'oauth2':
			return `oauth2 ${auth.name}`;
		case 'unknown':
			return auth.text;
	}
};

/**
 * Says who a request says it is.
 *
 * @param text - the file
 * @param index - the place of the request in it
 * @param auth - who; nothing for what its file says, or for nobody when it says nothing
 *
 * @returns the file
 */
export const setAuth = (text: string, index: number, auth: HttpAuth | null) =>
	setDirective(text, index, 'auth', auth ? [writeAuth(auth)] : []);

/**
 * Says which headers of its file a request does not take.
 *
 * @param text - the file
 * @param index - the place of the request in it
 * @param names - their names
 *
 * @returns the file
 */
export const setWithout = (
	text: string,
	index: number,
	names: readonly string[],
) =>
	setDirective(
		text,
		index,
		'without',
		names.length > 0 ? [names.join(', ')] : [],
	);

/**
 * Says whether a request goes with no cookies, and keeps none.
 *
 * @param text - the file
 * @param index - the place of the request in it
 * @param noCookies - whether it does
 *
 * @returns the file
 */
export const setNoCookies = (text: string, index: number, noCookies: boolean) =>
	setDirective(text, index, 'no-cookie-jar', noCookies ? [''] : []);

/**
 * Says what the requests of a file have in common, before the first of them. The file is
 * the same when it already says so.
 *
 * @param text - the file
 * @param common - what they have in common
 * @param common.auth - who they say they are; nothing for nobody
 * @param common.headers - the headers they go with
 *
 * @returns the file
 */
export const setCommon = (
	text: string,
	common: {
		auth: HttpAuth | null;
		headers: ReadonlyArray<{ name: string; value: string }>;
	},
) => {
	const file = parseHttpFile(text);
	const lines = linesOf(text);
	const written = [
		...common.headers
			.filter(({ name }) => name.trim() !== '')
			.map(
				(header) =>
					`# @common-header ${headerLine({ isOff: false, ...header })}`,
			),
		...(common.auth ? [`# @common-auth ${writeAuth(common.auth)}`] : []),
	].map(oneLine);
	const held = file.common?.lines ?? [];

	for (const at of held.toReversed()) lines.splice(at, 1);

	const [first] = file.requests;
	const limit = first
		? first.place.title === -1
			? first.place.start
			: first.place.title
		: lines.length;
	const variable = lines.findIndex((line) => line.trim().startsWith('@'));
	const at =
		held[0] ??
		Math.max(
			Math.min(
				limit,
				variable === -1 ? Number.POSITIVE_INFINITY : variable,
			),
			0,
		);
	const next = lines[at] ?? '';

	lines.splice(
		at,
		0,
		...written,
		...(written.length > 0 && held.length === 0 && next.trim() !== ''
			? ['']
			: []),
	);

	return lines.join(text.includes('\r\n') ? '\r\n' : '\n');
};

/**
 * Says where a gRPC request reads its messages from.
 *
 * @param text - the file
 * @param index - the place of the request in it
 * @param change - what changes
 * @param change.paths - the folders where the `.proto` files look for others
 * @param change.protos - the `.proto` files; none to ask the server
 *
 * @returns the file
 */
export const setProtos = (
	text: string,
	index: number,
	change: { paths?: readonly string[]; protos?: readonly string[] },
) => {
	let next = text;

	if (change.protos) next = setDirective(next, index, 'proto', change.protos);
	if (change.paths)
		next = setDirective(next, index, 'proto-path', change.paths);

	return next;
};

/**
 * Says what runs before a request. A request with no name others can write is given
 * one out of its title.
 *
 * @param text - the file
 * @param index - the place of the request in it
 * @param others - the places of the requests that run before it
 *
 * @returns the file
 */
export const setDepends = (
	text: string,
	index: number,
	others: readonly number[],
) => {
	let next = text;
	const names: string[] = [];

	for (const other of others) {
		const { requests } = parseHttpFile(next);
		const entry = requests[other];

		if (!entry) continue;

		const name =
			entry.id ||
			slugFor(
				entry.title || `${entry.method} ${entry.url}`,
				requests.map(({ id }) => id),
			);

		if (!entry.id) next = setDirective(next, other, 'name', [name]);
		names.push(name);
	}

	return setDirective(
		next,
		index,
		'depends',
		names.length > 0 ? [names.join(', ')] : [],
	);
};

/**
 * Calls a request something else.
 *
 * @param text - the file
 * @param index - the place of the request in it
 * @param title - what it is called; empty for its method and address
 *
 * @returns the file
 */
export const setTitle = (text: string, index: number, title: string) =>
	edit(text, index, (lines, { place }) => {
		const line = `### ${oneLine(title).trim()}`.trimEnd();

		if (place.title === -1) lines.splice(place.start, 0, line);
		else lines[place.title] = line;
	});

/**
 * Writes a request at the end of a file.
 *
 * @param text - the file
 * @param request - its text, from its `###`
 *
 * @returns the file; the request is the last one of it
 */
export const addRequest = (text: string, request: string) => {
	const isWindows = text.includes('\r\n');
	const held = linesOf(text).join('\n').trimEnd();
	const before = held === '' ? '' : `${held}\n\n`;
	const next = `${before}${request.trim()}\n`;

	return isWindows ? next.replaceAll('\n', '\r\n') : next;
};

/**
 * The text of a request, from its `###`.
 *
 * @param text - the file
 * @param index - the place of the request in it
 *
 * @returns its lines
 */
export const requestText = (text: string, index: number) => {
	const { common, requests } = parseHttpFile(text);
	const entry = requests[index];

	if (!entry) return '';

	const own = linesOf(text)
		// what is of the whole file may be written beside its first request
		.map((line, at) => (common?.lines.includes(at) ? null : line))
		.slice(entry.place.start, entry.place.to)
		.filter((line) => line !== null)
		.join('\n')
		.trimEnd();

	return [`### ${entry.title}`.trimEnd(), own, ''].join('\n');
};

/**
 * Writes a request again at the end, under another title and with no name: two may not
 * have the same.
 *
 * @param text - the file
 * @param index - the place of the request in it
 * @param title - what the new one is called
 *
 * @returns the file
 */
export const copyRequest = (text: string, index: number, title: string) => {
	const own = setTitle(requestText(text, index), 0, title);

	return addRequest(text, setDirective(own, 0, 'name', []));
};

/**
 * Takes a request away. What is of the whole file, written before it, stays: its
 * variables and what its requests have in common.
 *
 * @param text - the file
 * @param index - the place of the request in it
 *
 * @returns the file
 */
export const removeRequest = (text: string, index: number) =>
	edit(text, index, (lines, { place }) => {
		const common = parseHttpFile(text).common?.lines ?? [];
		const variables = lines
			.slice(Math.max(place.title, 0), place.start)
			.filter(
				(line, at) =>
					line.trim().startsWith('@') ||
					common.includes(Math.max(place.title, 0) + at),
			);
		const from =
			place.title === -1 || variables.length > 0
				? place.start
				: place.title;

		lines.splice(
			from,
			place.to - from,
			...common
				.filter((line) => line >= from && line < place.to)
				.map((line) => lines[line] ?? ''),
		);
	});

/**
 * Puts another request in the place of one: its method, address, headers and body.
 *
 * @param text - the file
 * @param index - the place of the request in it
 * @param request - what it asks now
 * @param request.body - its body
 * @param request.headers - its headers
 * @param request.method - its method
 * @param request.url - its address
 *
 * @returns the file
 */
export const replaceRequest = (
	text: string,
	index: number,
	request: {
		body: string | null;
		headers: ReadonlyArray<readonly [name: string, value: string]>;
		method: string;
		url: string;
	},
) => {
	let next = setTarget(text, index, request);

	next = edit(next, index, (lines, { headers, line, offParams }) => {
		const gone = [...headers, ...offParams]
			.map((one) => one.line)
			.toSorted((a, b) => b - a);

		for (const at of gone) lines.splice(at, 1);

		lines.splice(
			line,
			0,
			...request.headers.map(([name, value]) =>
				headerLine({ isOff: false, name, value }),
			),
		);
	});

	return setBody(next, index, request.body);
};
